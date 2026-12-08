import jwt
import json
import httpx
from fastapi import Request
from config.enums import RedisInitKeyConfig
from config.env import JwtConfig
from exceptions.exception import ServiceException
from module_admin.entity.vo.common_vo.common_vo import CrudResponseModel
from module_admin.entity.vo.sys_vo.online_vo import DeleteOnlineModel, OnlineQueryModel


class OnlineService:
    """
    在线用户管理模块服务层
    """

    @classmethod
    async def get_online_list_services(cls, request: Request, query_object: OnlineQueryModel):
        """
        获取在线用户表信息service

        :param request: Request对象
        :param query_object: 查询参数对象
        :return: 在线用户列表信息
        """
        online_info_list = []
        access_token_keys = await request.app.state.redis.keys(f'{RedisInitKeyConfig.ACCESS_TOKEN.key}:*')
        for token_key in access_token_keys or []:
            try:
                token_value = await request.app.state.redis.get(token_key)
                if not token_value:
                    continue
                payload = jwt.decode(token_value, JwtConfig.jwt_secret_key, algorithms=[JwtConfig.jwt_algorithm])

                login_info = payload.get('login_info') or {}

                session_id = payload.get('session_id')
                if not session_id:
                    await request.app.state.redis.delete(token_key)
                    continue

                online_heartbeat_exists = await request.app.state.redis.exists(
                    f'{RedisInitKeyConfig.ONLINE_HEARTBEAT.key}:{session_id}'
                )
                if not online_heartbeat_exists:
                    continue

                online_dict = dict(
                    token_id=session_id,
                    user_name=payload.get('phonenumber'),
                    dept_name=payload.get('dept_name'),
                    ipaddr=login_info.get('ipaddr'),
                    login_location=login_info.get('login_location'),
                    browser=login_info.get('browser'),
                    os=login_info.get('os'),
                    login_time=login_info.get('login_time'),
                )
                if query_object.phonenumber and not query_object.ipaddr:
                    if query_object.phonenumber == payload.get('phonenumber'):
                        online_info_list.append(online_dict)
                elif not query_object.phonenumber and query_object.ipaddr:
                    if query_object.ipaddr == login_info.get('ipaddr'):
                        online_info_list.append(online_dict)
                elif query_object.phonenumber and query_object.ipaddr:
                    if query_object.phonenumber == payload.get('phonenumber') and query_object.ipaddr == login_info.get(
                        'ipaddr'
                    ):
                        online_info_list.append(online_dict)
                else:
                    online_info_list.append(online_dict)
            except Exception:
                await request.app.state.redis.delete(token_key)
                continue

        # 获取小程序在线用户
        wxapp_online_keys = await request.app.state.redis.keys('wxapp:online_info:*')
        if wxapp_online_keys:
            for key in wxapp_online_keys:
                try:
                    val = await request.app.state.redis.get(key)
                    if val:
                        wx_info = json.loads(val)
                        if query_object.phonenumber and query_object.phonenumber != wx_info.get('user_name'):
                            continue
                        if query_object.ipaddr and query_object.ipaddr != wx_info.get('ipaddr'):
                            continue
                        online_info_list.append(wx_info)
                except Exception:
                    continue

        return online_info_list

    @classmethod
    async def delete_online_services(cls, request: Request, page_object: DeleteOnlineModel):
        """
        强退在线用户信息service

        :param request: Request对象
        :param page_object: 强退在线用户对象
        :return: 强退在线用户校验结果
        """
        if page_object.token_ids:
            token_id_list = page_object.token_ids.split(',')
            for token_id in token_id_list:
                # 处理普通用户强退
                await request.app.state.redis.delete(f'{RedisInitKeyConfig.ACCESS_TOKEN.key}:{token_id}')
                await request.app.state.redis.delete(f'{RedisInitKeyConfig.ONLINE_HEARTBEAT.key}:{token_id}')

                access_token_keys = await request.app.state.redis.keys(f'{RedisInitKeyConfig.ACCESS_TOKEN.key}:*')
                for token_key in access_token_keys or []:
                    token_value = await request.app.state.redis.get(token_key)
                    if not token_value:
                        continue
                    try:
                        payload = jwt.decode(
                            token_value,
                            JwtConfig.jwt_secret_key,
                            algorithms=[JwtConfig.jwt_algorithm],
                            options={'verify_exp': False},
                        )
                        if payload.get('session_id') == token_id:
                            await request.app.state.redis.delete(token_key)
                    except Exception:
                        await request.app.state.redis.delete(token_key)

                # 处理小程序用户强退
                if token_id.startswith('wxapp_'):
                    user_id = token_id.replace('wxapp_', '')
                    info_key = f'wxapp:online_info:{user_id}'
                    wx_token = None
                    try:
                        val = await request.app.state.redis.get(info_key)
                        if val:
                            wx_info = json.loads(val)
                            wx_token = wx_info.get('token_id')
                    except Exception:
                        wx_token = None
                    # 通知小程序后端注销会话
                    try:
                        async with httpx.AsyncClient() as client:
                            await client.post(
                                'http://127.0.0.1:36474/auth/force-logout',
                                json={'user_id': user_id, 'token': wx_token},
                                timeout=5.0,
                            )
                    except Exception as e:
                        print(f'Failed to notify wxapp backend for logout: {e}')
                    await request.app.state.redis.zrem('wxapp:online_users', user_id)
                    await request.app.state.redis.delete(info_key)
                else:
                    # 如果是 token，我们需要遍历 online_info 找到对应的 user_id
                    wxapp_info_keys = await request.app.state.redis.keys('wxapp:online_info:*')
                    for info_key in wxapp_info_keys:
                        val = await request.app.state.redis.get(info_key)
                        if val:
                            try:
                                info_dict = json.loads(val)
                                if info_dict.get('token_id') == token_id:
                                    user_id = info_key.split(':')[-1]
                                    # 通知小程序后端注销会话
                                    try:
                                        async with httpx.AsyncClient() as client:
                                            await client.post(
                                                'http://127.0.0.1:36474/auth/force-logout',
                                                json={'user_id': user_id, 'token': token_id},
                                                timeout=5.0,
                                            )
                                    except Exception as e:
                                        print(f'Failed to notify wxapp backend for logout: {e}')
                                    await request.app.state.redis.zrem('wxapp:online_users', user_id)
                                    await request.app.state.redis.delete(info_key)
                                    break
                            except Exception:
                                continue

            return CrudResponseModel(is_success=True, message='强退成功')
        else:
            raise ServiceException(message='传入session_id为空')

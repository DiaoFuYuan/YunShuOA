import inspect
import ipaddress
import json
import os
import requests
import time
from datetime import datetime
from zoneinfo import ZoneInfo
from fastapi import Request
from fastapi.responses import JSONResponse, ORJSONResponse, UJSONResponse
from functools import lru_cache, wraps
from typing import Literal, Optional
from user_agents import parse
from module_admin.entity.vo.sys_vo.log_vo import LogininforModel, OperLogModel
from module_admin.service.sys_service.log_service import LoginLogService, OperationLogService
from module_admin.service.sys_service.login_service import LoginService
from config.enums import BusinessType
from config.env import AppConfig
from exceptions.exception import AuthException, BusinessPermissionException, LoginException, ServiceException, ServiceWarning
from utils.log_util import logger
from utils.response_util import ResponseUtil


class Log:
    """
    日志装饰器
    """

    def __init__(
        self,
        title: str,
        business_type: BusinessType,
        log_type: Optional[Literal['login', 'operation']] = 'operation',
    ):
        """
        日志装饰器

        :param title: 当前日志装饰器装饰的模块标题
        :param business_type: 业务类型（OTHER其它 INSERT新增 UPDATE修改 DELETE删除 GRANT授权 EXPORT导出 IMPORT导入 FORCE强退 GENCODE生成代码 CLEAN清空数据）
        :param log_type: 日志类型（login表示登录日志，operation表示为操作日志）
        :return:
        """
        self.title = title
        self.business_type = business_type.value
        self.log_type = log_type

    def __call__(self, func):
        @wraps(func)
        async def wrapper(*args, **kwargs):
            start_time = time.time()
            # 获取被装饰函数的文件路径
            file_path = inspect.getfile(func)
            # 获取项目根路径
            project_root = os.getcwd()
            # 处理文件路径，去除项目根路径部分
            relative_path = os.path.relpath(file_path, start=project_root)[0:-2].replace('\\', '.')
            # 获取当前被装饰函数所在路径
            func_path = f'{relative_path}{func.__name__}()'
            # 获取上下文信息
            request: Request = kwargs.get('request')
            token = request.headers.get('Authorization')
            query_db = kwargs.get('log_db') or kwargs.get('query_db')
            request_method = request.method
            operator_type = 0
            user_agent = request.headers.get('User-Agent')
            if 'Windows' in user_agent or 'Macintosh' in user_agent or 'Linux' in user_agent:
                operator_type = 1
            if 'Mobile' in user_agent or 'Android' in user_agent or 'iPhone' in user_agent:
                operator_type = 2
            # 获取请求的url
            oper_url = request.url.path
            # 获取请求的ip及ip归属区域
            oper_ip = get_client_ip(request)
            oper_location = '内网IP'
            if AppConfig.app_ip_location_query:
                oper_location = get_ip_location(oper_ip)
            # 根据不同的请求类型使用不同的方法获取请求参数
            content_type = request.headers.get('Content-Type')
            if content_type and (
                'multipart/form-data' in content_type or 'application/x-www-form-urlencoded' in content_type
            ):
                payload = await request.form()
                oper_param = '\n'.join([f'{key}: {value}' for key, value in payload.items()])
            else:
                payload = await request.body()
                # 通过 request.path_params 直接访问路径参数
                path_params = request.path_params
                oper_param = {}
                if payload:
                    oper_param.update(json.loads(str(payload, 'utf-8')))
                if path_params:
                    oper_param.update(path_params)
                oper_param = json.dumps(oper_param, ensure_ascii=False)
            # 日志表请求参数字段长度最大为2000，因此在此处判断长度
            if len(oper_param) > 2000:
                oper_param = '请求参数过长'

            # 获取操作时间
            oper_time = datetime.now(tz=ZoneInfo(AppConfig.app_timezone)).replace(tzinfo=None)
            # 此处在登录之前向原始函数传递一些登录信息，用于监测在线用户的相关信息
            login_log = {}
            if self.log_type == 'login':
                user_agent_info = parse(user_agent)
                browser = f'{user_agent_info.browser.family}'
                system_os = f'{user_agent_info.os.family}'
                if user_agent_info.browser.version != ():
                    browser += f' {user_agent_info.browser.version[0]}'
                if user_agent_info.os.version != ():
                    system_os += f' {user_agent_info.os.version[0]}'
                login_log = dict(
                    ipaddr=oper_ip,
                    login_location=oper_location,
                    browser=browser,
                    os=system_os,
                    login_time=oper_time.strftime('%Y-%m-%d %H:%M:%S'),
                )
                kwargs['form_data'].login_info = login_log
            try:
                # 调用原始函数
                result = await func(*args, **kwargs)
            except (LoginException, ServiceWarning) as e:
                logger.warning(e.message)
                result = ResponseUtil.failure(data=e.data, msg=e.message)
            except ServiceException as e:
                logger.error(e.message)
                result = ResponseUtil.error(data=e.data, msg=e.message)
            except BusinessPermissionException:
                # 身份级业务权限异常必须穿透到全局处理器，返回真实 HTTP 403 + required_permission
                raise
            except Exception as e:
                logger.exception(e)
                result = ResponseUtil.error(msg='登录服务异常，请稍后重试')
            # 获取请求耗时
            cost_time = float(time.time() - start_time) * 100
            # 判断请求是否来自api文档
            request_from_swagger = (
                request.headers.get('referer').endswith('docs') if request.headers.get('referer') else False
            )
            request_from_redoc = (
                request.headers.get('referer').endswith('redoc') if request.headers.get('referer') else False
            )
            # 根据响应结果的类型使用不同的方法获取响应结果参数
            if (
                isinstance(result, JSONResponse)
                or isinstance(result, ORJSONResponse)
                or isinstance(result, UJSONResponse)
            ):
                result_dict = json.loads(str(result.body, 'utf-8'))
            else:
                if request_from_swagger or request_from_redoc:
                    result_dict = {}
                else:
                    if result.status_code == 200:
                        result_dict = {'code': result.status_code, 'message': '获取成功'}
                    else:
                        result_dict = {'code': result.status_code, 'message': '获取失败'}
            json_result = json.dumps(result_dict, ensure_ascii=False)
            # 根据响应结果获取响应状态及异常信息
            status = 1
            error_msg = ''
            if result_dict.get('code') == 200:
                status = 0
            else:
                error_msg = result_dict.get('msg')
            # 根据日志类型向对应的日志表插入数据
            if self.log_type == 'login':
                # 登录请求来自于api文档时不记录登录日志，其余情况则记录
                if request_from_swagger or request_from_redoc:
                    pass
                else:
                    user = kwargs.get('form_data')
                    user_name = user.username
                    login_log['login_time'] = oper_time
                    login_log['user_name'] = user_name
                    login_log['status'] = str(status)
                    login_log['msg'] = result_dict.get('msg')

                    try:
                        await LoginLogService.add_login_log_services(query_db, LogininforModel(**login_log))
                    except Exception as e:
                        logger.exception(e)
            else:
                current_user = kwargs.get('current_user')
                if current_user is None:
                    raise AuthException(data='', message='未获取到当前登录用户，请检查接口是否显式声明 current_user 参数')
                oper_name = current_user.user.phonenumber
                dept_name = current_user.user.dept.dept_name if current_user.user.dept else None
                operation_log = OperLogModel(
                    title=self.title,
                    business_type=self.business_type,
                    method=func_path,
                    request_method=request_method,
                    operator_type=operator_type,
                    oper_name=oper_name,
                    dept_name=dept_name,
                    oper_url=oper_url,
                    oper_ip=oper_ip,
                    oper_location=oper_location,
                    oper_param=oper_param,
                    json_result=json_result,
                    status=status,
                    error_msg=error_msg,
                    oper_time=oper_time,
                    cost_time=int(cost_time),
                )
                try:
                    await OperationLogService.add_operation_log_services(query_db, operation_log)
                except Exception as e:
                    logger.exception(e)

            return result

        return wrapper


@lru_cache()
def get_ip_location(oper_ip: str):
    """
    查询ip归属区域

    :param oper_ip: 需要查询的ip
    :return: ip归属区域
    """
    oper_location = '内网IP'
    try:
        oper_ip = normalize_ip(oper_ip)
        if not oper_ip:
            return '未知'
        if oper_ip == 'localhost':
            return '内网IP'
        try:
            ip_obj = ipaddress.ip_address(oper_ip)
            if ip_obj.is_private or ip_obj.is_loopback or ip_obj.is_link_local:
                return '内网IP'
        except ValueError:
            return '未知'

        if oper_ip != '127.0.0.1':
            oper_location = '未知'
            ip_result = requests.get(
                f'https://qifu-api.baidubce.com/ip/geo/v1/district?ip={oper_ip}',
                timeout=3,
            )
            if ip_result.status_code == 200:
                data = (ip_result.json() or {}).get('data') or {}
                prov = data.get('prov')
                city = data.get('city')
                if prov and city:
                    oper_location = f'{prov}-{city}'
                elif prov:
                    oper_location = str(prov)
                elif city:
                    oper_location = str(city)

            if oper_location == '未知':
                fallback = requests.get(
                    f'http://ip-api.com/json/{oper_ip}?fields=status,country,regionName,city,message',
                    timeout=3,
                )
                if fallback.status_code == 200:
                    fj = fallback.json() or {}
                    if fj.get('status') == 'success':
                        region = fj.get('regionName')
                        city = fj.get('city')
                        country = fj.get('country')
                        if region and city:
                            oper_location = f'{region}-{city}'
                        elif region:
                            oper_location = str(region)
                        elif city:
                            oper_location = str(city)
                        elif country:
                            oper_location = str(country)
    except Exception as e:
        oper_location = '未知'
        print(e)
    return oper_location


def get_client_ip(request: Request) -> str:
    x_forwarded_for = request.headers.get('X-Forwarded-For')
    if x_forwarded_for:
        parts = [p.strip() for p in x_forwarded_for.split(',') if p and p.strip()]
        if parts:
            return normalize_ip(parts[0])

    x_real_ip = request.headers.get('X-Real-IP')
    if x_real_ip and x_real_ip.strip():
        return normalize_ip(x_real_ip.strip())

    remote_addr = request.headers.get('remote_addr')
    if remote_addr and remote_addr.strip():
        return normalize_ip(remote_addr.strip())

    if request.client and request.client.host:
        return normalize_ip(request.client.host)

    return ''


def normalize_ip(ip_str: str) -> str:
    if not ip_str:
        return ''
    ip_str = str(ip_str).strip()
    if not ip_str:
        return ''
    if ',' in ip_str:
        ip_str = ip_str.split(',')[0].strip()
    if ip_str.startswith('[') and ip_str.endswith(']'):
        ip_str = ip_str[1:-1]

    try:
        return str(ipaddress.ip_address(ip_str))
    except ValueError:
        pass

    if ':' in ip_str and '.' in ip_str:
        left, right = ip_str.rsplit(':', 1)
        if right.isdigit():
            try:
                return str(ipaddress.ip_address(left))
            except ValueError:
                return ''
    return ''

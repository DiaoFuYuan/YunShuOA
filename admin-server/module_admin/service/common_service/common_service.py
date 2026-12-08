import os
from datetime import datetime
from fastapi import BackgroundTasks, Request, UploadFile
from config.env import UploadConfig
from exceptions.exception import ServiceException
from module_admin.entity.vo.common_vo.common_vo import CrudResponseModel, UploadResponseModel
from utils.upload_util import UploadUtil


class CommonService:
    """
    通用模块服务层
    """

    @staticmethod
    def _resolve_within(base_dir: str, user_path: str, *, flatten: bool = True) -> str:
        """把用户传入的相对路径安全地解析到 base_dir 之下。

        安全（2026-12-05 C2 修复）：
        旧实现只检查 '..'，无法拦住**绝对路径**——
        os.path.join('df_admin/download_path', '/etc/passwd') 会直接返回
        '/etc/passwd'，任何人登录后即可读取 .env / RSA 私钥 / 全站日志。

        这里的做法：
          1. flatten=True 时先取 basename，丢弃目录成分
             （下载目录按文件名平铺；同时天然覆盖 '../' 与绝对路径）
          2. flatten=False 时保留相对层级（上传目录需要保留 年/月/日 子目录）
          3. realpath 归一化 `..` 后，再用 commonpath 校验结果仍在 base_dir 内
             （同时拦住符号链接逃逸）
        文件不存在或穿越一律拒绝。
        """
        raw = str(user_path or '').strip()
        if not raw or '\x00' in raw:
            raise ServiceException(message='文件名称不合法')
        # 下载目录按文件名平铺：绝对路径与 '..' 一律直接判非法，
        # 不再靠「文件不存在」兜底，避免用错误消息探测目录内容。
        if flatten and (os.path.isabs(raw) or '..' in raw.replace('\\', '/')):
            raise ServiceException(message='文件名称不合法')

        if flatten:
            safe_path = os.path.basename(raw)
        else:
            safe_path = raw.replace('\\', '/').lstrip('/')
        if not safe_path or safe_path in ('.', '..'):
            raise ServiceException(message='文件名称不合法')

        base_real = os.path.realpath(base_dir)
        target_real = os.path.realpath(os.path.join(base_real, safe_path))
        try:
            inside = os.path.commonpath([base_real, target_real]) == base_real
        except ValueError:
            inside = False
        if not inside:
            raise ServiceException(message='文件名称不合法')
        if not UploadUtil.check_file_exists(target_real):
            raise ServiceException(message='文件不存在')
        return target_real

    @classmethod
    async def upload_service(cls, request: Request, file: UploadFile):
        """
        通用上传service

        :param request: Request对象
        :param file: 上传文件对象
        :return: 上传结果
        """
        if not UploadUtil.check_file_extension(file):
            raise ServiceException(message='文件类型不合法')
        else:
            relative_path = f'upload/{datetime.now().strftime("%Y")}/{datetime.now().strftime("%m")}/{datetime.now().strftime("%d")}'
            dir_path = os.path.join(UploadConfig.UPLOAD_PATH, relative_path)
            try:
                os.makedirs(dir_path)
            except FileExistsError:
                pass
            filename = f'{file.filename.rsplit(".", 1)[0]}_{datetime.now().strftime("%Y%m%d%H%M%S")}{UploadConfig.UPLOAD_MACHINE}{UploadUtil.generate_random_number()}.{file.filename.rsplit(".")[-1]}'
            filepath = os.path.join(dir_path, filename)
            with open(filepath, 'wb') as f:
                # 流式写出大型文件，这里的10代表10MB
                for chunk in iter(lambda: file.file.read(1024 * 1024 * 10), b''):
                    f.write(chunk)

            return CrudResponseModel(
                is_success=True,
                result=UploadResponseModel(
                    file_name=f'{UploadConfig.UPLOAD_PREFIX}/{relative_path}/{filename}',
                    new_file_name=filename,
                    original_filename=file.filename,
                    url=f'{request.base_url}{UploadConfig.UPLOAD_PREFIX[1:]}/{relative_path}/{filename}',
                ),
                message='上传成功',
            )

    @classmethod
    async def download_services(cls, background_tasks: BackgroundTasks, file_name, delete: bool):
        """
        下载下载目录文件service

        :param background_tasks: 后台任务对象
        :param file_name: 下载的文件名称
        :param delete: 是否在下载完成后删除文件
        :return: 上传结果
        """
        # 安全（2026-12-05 C2）：绝对路径/../ 一律拦在下载目录之外；
        # 且 delete=true 只能删除该目录内已通过校验的文件，不再是任意路径删除。
        filepath = cls._resolve_within(UploadConfig.DOWNLOAD_PATH, file_name)
        if delete:
            background_tasks.add_task(UploadUtil.delete_file, filepath)
        return CrudResponseModel(
            is_success=True,
            result=UploadUtil.generate_file(filepath),
            message='下载成功',
        )

    @classmethod
    async def download_resource_services(cls, resource: str):
        """
        下载上传目录文件service

        :param resource: 下载的文件名称
        :return: 上传结果
        """
        raw = str(resource or '').strip()
        filename = raw.rsplit('/', 1)[-1]
        # 文件名必须符合上传时生成的「名称_时间戳A随机码」格式
        if (
            not filename
            or '..' in filename
            or not UploadUtil.check_file_timestamp(filename)
            or not UploadUtil.check_file_machine(filename)
            or not UploadUtil.check_file_random_code(filename)
        ):
            raise ServiceException(message='文件名称不合法')

        # 安全（2026-12-05 C2）：resource 不以 /profile 开头时，
        # 旧实现会直接把 resource 当作绝对路径读取。这里先还原成上传目录内的
        # 相对路径，再用统一约束解析，确保结果只能落在 UPLOAD_PATH 之内。
        relative = raw.replace(UploadConfig.UPLOAD_PREFIX, '', 1).lstrip('/')
        # 上传目录保留 年/月/日 子目录结构，因此 flatten=False
        filepath = cls._resolve_within(
            UploadConfig.UPLOAD_PATH, relative, flatten=False
        )

        return CrudResponseModel(
            is_success=True,
            result=UploadUtil.generate_file(filepath),
            message='下载成功',
        )

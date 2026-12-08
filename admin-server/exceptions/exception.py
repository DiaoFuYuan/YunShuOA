class LoginException(Exception):
    """
    自定义登录异常LoginException
    """

    def __init__(self, data: str = None, message: str = None):
        self.data = data
        self.message = message


class AuthException(Exception):
    """
    自定义令牌异常AuthException
    """

    def __init__(self, data: str = None, message: str = None):
        self.data = data
        self.message = message


class PermissionException(Exception):
    """
    自定义权限异常PermissionException
    """

    def __init__(self, data: str = None, message: str = None):
        self.data = data
        self.message = message


class BusinessPermissionException(Exception):
    """
    身份级业务权限异常（CheckFormActionAuth 使用）。

    与 PermissionException 的区别：统一返回真实 HTTP 403，
    并在响应体中携带 required_permission，便于前端区分
    “无功能权限 / 无数据范围权限 / 权限未注册”。
    """

    def __init__(self, message: str = None, required_permission: str = None):
        self.message = message
        self.required_permission = required_permission


class ServiceException(Exception):
    """
    自定义服务异常ServiceException
    """

    def __init__(self, data: str = None, message: str = None):
        self.data = data
        self.message = message


class ServiceWarning(Exception):
    """
    自定义服务警告ServiceWarning
    """

    def __init__(self, data: str = None, message: str = None):
        self.data = data
        self.message = message


class ModelValidatorException(Exception):
    """
    自定义模型校验异常ModelValidatorException
    """

    def __init__(self, data: str = None, message: str = None):
        self.data = data
        self.message = message


class RateLimitException(Exception):
    """
    自定义限流异常 RateLimitException

    用于多维度登录限流触发时抛出，携带 Retry-After 秒数。
    HTTP 429 Too Many Requests。
    """

    def __init__(self, data: str = None, message: str = None, retry_after: int = None):
        self.data = data
        self.message = message or '请求过于频繁，请稍后再试'
        self.retry_after = retry_after or 60


class CaptchaException(Exception):
    """
    自定义验证码异常 CaptchaException

    点击验证码验证失败时抛出，统一错误消息避免泄露哪个点错误。
    """

    def __init__(self, data: str = None, message: str = None):
        self.data = data
        self.message = message or '验证失败，请重试'

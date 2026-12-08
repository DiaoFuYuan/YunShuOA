from enum import Enum


class BusinessType(Enum):
    """
    业务操作类型

    OTHER: 其它
    INSERT: 新增
    UPDATE: 修改
    DELETE: 删除
    GRANT: 授权
    EXPORT: 导出
    IMPORT: 导入
    FORCE: 强退
    GENCODE: 生成代码
    CLEAN: 清空数据
    """

    OTHER = 0
    INSERT = 1
    UPDATE = 2
    DELETE = 3
    GRANT = 4
    EXPORT = 5
    IMPORT = 6
    FORCE = 7
    GENCODE = 8
    CLEAN = 9


class RedisInitKeyConfig(Enum):
    """
    系统内置Redis键名
    """

    @property
    def key(self):
        return self.value.get('key')

    @property
    def remark(self):
        return self.value.get('remark')

    ACCESS_TOKEN = {'key': 'access_token', 'remark': '登录令牌信息'}
    SYS_DICT = {'key': 'sys_dict', 'remark': '数据字典'}
    SYS_CONFIG = {'key': 'sys_config', 'remark': '配置信息'}
    CAPTCHA_CODES = {'key': 'captcha_codes', 'remark': '图片验证码'}
    ACCOUNT_LOCK = {'key': 'account_lock', 'remark': '用户锁定'}
    PASSWORD_ERROR_COUNT = {'key': 'password_error_count', 'remark': '密码错误次数'}
    ONLINE_HEARTBEAT = {'key': 'online_heartbeat', 'remark': '在线用户心跳'}
    # ── 安全增强 Redis 键 ──
    CAPTCHA_CHALLENGE = {'key': 'captcha:challenge', 'remark': '点击验证码挑战'}
    CAPTCHA_TICKET = {'key': 'captcha:ticket', 'remark': '验证码票据（仅存哈希）'}
    CAPTCHA_RATE_LIMIT = {'key': 'captcha:rate_limit', 'remark': '验证码接口频率限制'}
    ACCOUNT_FAILURE = {'key': 'login_failure:account', 'remark': '账号登录失败计数'}
    IP_ACCOUNT_FAILURE = {'key': 'login_failure:ip_account', 'remark': 'IP+账号组合失败计数'}
    IP_GLOBAL_FAILURE = {'key': 'login_failure:ip_global', 'remark': 'IP 全局失败计数'}
    ACCOUNT_BLOCK = {'key': 'login_block:account', 'remark': '账号封禁标记'}
    IP_ACCOUNT_BLOCK = {'key': 'login_block:ip_account', 'remark': 'IP+账号封禁标记'}
    IP_GLOBAL_BLOCK = {'key': 'login_block:ip_global', 'remark': 'IP 全局封禁标记'}
    ACCOUNT_CONSECUTIVE_BLOCKS = {'key': 'login_block:consecutive', 'remark': '连续封禁次数（指数退避）'}
    MFA_TRANSACTION = {'key': 'mfa:transaction', 'remark': 'MFA 事务'}
    SESSION_STORE = {'key': 'session:store', 'remark': 'Cookie 会话存储'}
    SESSION_USER_INDEX = {'key': 'session:user_index', 'remark': '用户→会话索引（批量撤销）'}

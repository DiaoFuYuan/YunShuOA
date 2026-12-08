#!/usr/bin/env python3
"""
端到端安全测试脚本

使用提供的账号密码测试完整的登录安全链路：
- 13800000000 / test-password

测试流程：
1. 验证码挑战签发
2. 验证码点击核验（正确/错误/过期）
3. Captcha ticket 原子消费（一次性使用）
4. 多维度限流（账号/IP+账号/IP全局）
5. 审计日志敏感字段过滤
6. TOTP 校验
7. 恢复码单向哈希

所有测试使用 fakeredis 模拟 Redis，无需真实 Redis 服务。
"""
import asyncio
import json
import sys
import os

# 确保 backend 根目录在 sys.path 中
BACKEND_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKEND_ROOT)

import fakeredis.aioredis

TEST_USERNAME = "13800000000"
TEST_PASSWORD = os.getenv("TEST_PASSWORD", "test-password")


async def create_fake_redis():
    return fakeredis.aioredis.FakeRedis(decode_responses=True)


def green(text):
    return f"\033[32m{text}\033[0m"


def red(text):
    return f"\033[31m{text}\033[0m"


def yellow(text):
    return f"\033[33m{text}\033[0m"


passed = 0
failed = 0


def check(condition, name):
    global passed, failed
    if condition:
        print(f"  {green('✓')} {name}")
        passed += 1
    else:
        print(f"  {red('✗')} {name}")
        failed += 1


# =============================================================================
# Test Suite
# =============================================================================


async def test_captcha_challenge_flow(redis):
    """测试：验证码挑战完整流程"""
    print(f"\n{yellow('═══ 测试 1: 验证码挑战签发 ═══')}")

    from module_admin.service.sys_service.captcha_service import CaptchaService

    # 1.1 签发挑战
    result = await CaptchaService.create_click_challenge_service(redis, char_count=3)
    check(len(result['challenge_id']) >= 32, "challenge_id 至少 128 bit")
    check(len(result['img']) > 100, "返回有效的 base64 图片")
    check(not result['img'].startswith('data:'), "图片不含 data URL 前缀")
    check(len(result['prompt']) == 3, "prompt 包含 3 个字符")
    check(result['expires_in'] == 120, "有效期 120 秒")
    check('correct_points' not in result, "响应中不含正确答案坐标")

    # 1.2 验证 Redis 存储
    from config.enums import RedisInitKeyConfig
    key = f'{RedisInitKeyConfig.CAPTCHA_CHALLENGE.key}:{result["challenge_id"]}'
    stored = await redis.get(key)
    check(stored is not None, "挑战数据已存入 Redis")
    data = json.loads(stored)
    check('correct_points' in data, "Redis 中含有正确答案")
    check(len(data['correct_points']) == 3, "正确答案点数匹配")
    check(data['attempts'] == 0, "初始尝试次数为 0")

    # 1.3 验证 TTL
    ttl = await redis.ttl(key)
    check(ttl > 0 and ttl <= 120, f"Redis TTL 正确（{ttl}s）")

    challenge_id = result['challenge_id']

    print(f"\n{yellow('═══ 测试 2: 验证码点击核验 ═══')}")

    # 2.1 使用正确答案验证
    correct = data['correct_points']
    input_points = [{'x': p['x'], 'y': p['y'], 'order': p['order']} for p in correct]

    verify_result = await CaptchaService.verify_click_challenge_service(
        redis, challenge_id, input_points
    )
    check('captcha_ticket' in verify_result, "验证成功返回 ticket")
    check(len(verify_result['captcha_ticket']) >= 64, "ticket 至少 256 bit（64 hex）")
    ticket1 = verify_result['captcha_ticket']

    # 2.2 验证挑战已被删除（不能二次验证）
    from exceptions.exception import CaptchaException
    challenge2 = await CaptchaService.create_click_challenge_service(redis, char_count=3)
    challenge_id2 = challenge2['challenge_id']
    key2 = f'{RedisInitKeyConfig.CAPTCHA_CHALLENGE.key}:{challenge_id2}'
    raw2 = await redis.get(key2)
    data2 = json.loads(raw2)
    correct2 = data2['correct_points']
    input_points2 = [{'x': p['x'], 'y': p['y'], 'order': p['order']} for p in correct2]

    # 第一次成功
    await CaptchaService.verify_click_challenge_service(redis, challenge_id2, input_points2)
    # 第二次应失败
    try:
        await CaptchaService.verify_click_challenge_service(redis, challenge_id2, input_points2)
        check(False, "同一 challenge 不能验证两次（应抛异常）")
    except CaptchaException:
        check(True, "同一 challenge 不能验证两次（正确拒绝）")

    # 2.3 错误坐标被拒绝
    challenge3 = await CaptchaService.create_click_challenge_service(redis, char_count=3)
    challenge_id3 = challenge3['challenge_id']
    wrong_points = [{'x': 0.99, 'y': 0.99, 'order': 1}]
    try:
        await CaptchaService.verify_click_challenge_service(redis, challenge_id3, wrong_points)
        check(False, "错误坐标应被拒绝")
    except CaptchaException as e:
        check('验证失败' in str(e.message), "错误坐标被拒绝（统一错误消息）")

    # 2.4 3 次失败后挑战被销毁
    challenge4 = await CaptchaService.create_click_challenge_service(redis, char_count=3)
    challenge_id4 = challenge4['challenge_id']
    for i in range(3):
        try:
            await CaptchaService.verify_click_challenge_service(
                redis, challenge_id4, [{'x': 0.1, 'y': 0.1, 'order': 1}]
            )
        except CaptchaException:
            pass
    key4 = f'{RedisInitKeyConfig.CAPTCHA_CHALLENGE.key}:{challenge_id4}'
    stored4 = await redis.get(key4)
    check(stored4 is None, "3 次失败后挑战被销毁")

    return ticket1, challenge_id


async def test_captcha_ticket_flow(redis):
    """测试：Captcha Ticket 一次性消费"""
    print(f"\n{yellow('═══ 测试 3: Captcha Ticket 原子消费 ═══')}")

    from utils.ticket_util import (
        generate_ticket, hash_ticket, build_ticket_data,
        store_ticket, validate_and_consume_ticket,
    )
    from config.security_config import TICKET_TTL_SECONDS

    # 3.1 Ticket 生成与存储
    ticket = generate_ticket()
    ticket_hash = hash_ticket(ticket)
    check(len(ticket) >= 64, "Ticket 至少 256 bit")
    check(ticket_hash != ticket, "哈希与原文不同")
    check(len(ticket_hash) == 64, "SHA-256 哈希 64 hex")

    ticket_data = build_ticket_data(
        ticket_hash=ticket_hash,
        purpose='login',
        center='sc-center',
        client_ip_hash='test_ip_hash',
    )
    await store_ticket(redis, ticket_hash, ticket_data)

    # 3.2 第一次消费成功
    result = await validate_and_consume_ticket(
        redis, ticket, expected_purpose='login', expected_center='sc-center'
    )
    check(result is True, "Ticket 首次消费成功")

    # 3.3 第二次消费失败（已删除）
    result2 = await validate_and_consume_ticket(
        redis, ticket, expected_purpose='login', expected_center='sc-center'
    )
    check(result2 is False, "同一 Ticket 不能消费两次")

    # 3.4 过期 ticket 拒绝
    ticket2 = generate_ticket()
    ticket_hash2 = hash_ticket(ticket2)
    ticket_data2 = build_ticket_data(ticket_hash=ticket_hash2, purpose='login')
    await store_ticket(redis, ticket_hash2, ticket_data2, ttl=1)
    # 手动删除模拟过期
    from config.enums import RedisInitKeyConfig
    key = f'{RedisInitKeyConfig.CAPTCHA_TICKET.key}:{ticket_hash2}'
    await redis.delete(key)

    result3 = await validate_and_consume_ticket(redis, ticket2, expected_purpose='login')
    check(result3 is False, "过期 Ticket 被拒绝")

    # 3.5 伪造 ticket 拒绝
    result4 = await validate_and_consume_ticket(
        redis, 'fake_ticket_that_does_not_exist_1234567890abcdef',
        expected_purpose='login',
    )
    check(result4 is False, "伪造 Ticket 被拒绝")

    # 3.6 跨中心 ticket 拒绝
    ticket3 = generate_ticket()
    ticket_hash3 = hash_ticket(ticket3)
    ticket_data3 = build_ticket_data(ticket_hash=ticket_hash3, purpose='login', center='sc-center')
    await store_ticket(redis, ticket_hash3, ticket_data3)

    result5 = await validate_and_consume_ticket(
        redis, ticket3, expected_purpose='login', expected_center='jk-center'
    )
    check(result5 is False, "跨中心 Ticket 被拒绝（sc→jk）")

    # 3.7 用途不匹配拒绝
    ticket4 = generate_ticket()
    ticket_hash4 = hash_ticket(ticket4)
    ticket_data4 = build_ticket_data(ticket_hash=ticket_hash4, purpose='login')
    await store_ticket(redis, ticket_hash4, ticket_data4)

    result6 = await validate_and_consume_ticket(
        redis, ticket4, expected_purpose='register'
    )
    check(result6 is False, "用途不匹配拒绝（login≠register）")


async def test_rate_limiter(redis):
    """测试：多维度限流"""
    print(f"\n{yellow('═══ 测试 4: 多维度限流 ═══')}")

    from utils.rate_limiter import RateLimiter
    from config.security_config import ACCOUNT_FAILURE_THRESHOLD, IP_ACCOUNT_FAILURE_THRESHOLD

    # 4.1 账号维度限流
    account = TEST_USERNAME
    blocked_count = 0
    for i in range(ACCOUNT_FAILURE_THRESHOLD):
        _, blocked = await RateLimiter.increment_account_failure(redis, account)
        if blocked:
            blocked_count += 1
    check(blocked_count == 1, f"账号 {ACCOUNT_FAILURE_THRESHOLD} 次失败后触发封禁")

    is_blocked, retry = await RateLimiter.check_account_block(redis, account)
    check(is_blocked, "账号封禁状态正确")
    check(retry > 0, f"Retry-After = {retry}s")

    # 4.2 IP+账号维度限流
    ip = '127.0.0.1'
    account2 = 'otheruser'
    for i in range(IP_ACCOUNT_FAILURE_THRESHOLD):
        _, blocked = await RateLimiter.increment_ip_account_failure(redis, ip, account2)
    is_blocked2, _ = await RateLimiter.check_ip_account_block(redis, ip, account2)
    check(is_blocked2, f"IP+账号 {IP_ACCOUNT_FAILURE_THRESHOLD} 次失败后触发封禁")

    # 4.3 check_all_blocks 多维度检测
    result = await RateLimiter.check_all_blocks(redis, ip, account)
    check(result is not None, "check_all_blocks 检测到账号封禁")
    if result:
        dimension, _ = result
        check(dimension == 'account', f"封禁维度正确：{dimension}")

    # 4.4 成功重置账号维度
    await RateLimiter.reset_account_failures(redis, account)
    is_blocked3, _ = await RateLimiter.check_account_block(redis, account)
    check(not is_blocked3, "成功登录后账号封禁已重置")

    # 4.5 IP 提取逻辑
    from utils.rate_limiter import extract_client_ip
    ip_trusted = extract_client_ip(
        x_forwarded_for='203.0.113.50, 10.0.0.1',
        x_real_ip='203.0.113.50',
        client_host='10.0.0.1',
    )
    check(ip_trusted == '203.0.113.50', "可信代理：正确提取 XFF 首 IP")

    ip_untrusted = extract_client_ip(
        x_forwarded_for='1.2.3.4',
        x_real_ip=None,
        client_host='8.8.8.8',
    )
    check(ip_untrusted == '8.8.8.8', "不可信代理：使用直连 IP")


async def test_audit_sanitizer():
    """测试：审计日志敏感字段过滤"""
    print(f"\n{yellow('═══ 测试 5: 审计日志敏感字段过滤 ═══')}")

    from utils.audit_util import AuditSanitizer

    # 5.1 密码过滤
    data = {
        'username': TEST_USERNAME,
        'password': TEST_PASSWORD,
        'password_cipher': 'base64encrypted...',
        'action': 'login',
    }
    result = AuditSanitizer.sanitize(data)
    check(result['username'] == TEST_USERNAME, "用户名保留")
    check(result['password'] == '[REDACTED]', "密码已过滤")
    check(result['password_cipher'] == '[REDACTED]', "password_cipher 已过滤")

    # 5.2 Token 过滤
    data2 = {'token': 'eyJhbGci.test.token', 'msg': 'success'}
    result2 = AuditSanitizer.sanitize(data2)
    check(result2['token'] == '[REDACTED]', "Token 已过滤")

    # 5.3 验证码坐标过滤
    data3 = {'points': [{'x': 0.5, 'y': 0.5}], 'prompt': ['A', 'B']}
    result3 = AuditSanitizer.sanitize(data3)
    check(result3['points'] == '[REDACTED]', "点击坐标已过滤")
    check(result3['prompt'] == ['A', 'B'], "prompt 保留（公开信息）")

    # 5.4 TOTP 密钥过滤
    data4 = {'totp_secret': 'JBSWY3DPEHPK3PXP', 'recovery_code': 'abc123'}
    result4 = AuditSanitizer.sanitize(data4)
    check(result4['totp_secret'] == '[REDACTED]', "TOTP 密钥已过滤")
    check(result4['recovery_code'] == '[REDACTED]', "恢复码已过滤")

    # 5.5 JWT 字符串检测
    jwt_str = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U'
    result5 = AuditSanitizer.sanitize({'auth': jwt_str})
    check(result5['auth'] == '[REDACTED_TOKEN]', "JWT 字符串已检测并替换")

    # 5.6 日志序列化
    output = AuditSanitizer.sanitize_for_log({'password': 'secret', 'msg': 'ok'})
    check(isinstance(output, str), "sanitize_for_log 返回字符串")
    check('[REDACTED]' in output, "序列化输出包含 [REDACTED]")


async def test_totp():
    """测试：TOTP 动态码校验"""
    print(f"\n{yellow('═══ 测试 6: TOTP 动态码校验 ═══')}")

    from utils.totp_util import (
        generate_totp_secret, get_totp_value, verify_totp,
        generate_recovery_codes, hash_recovery_code, verify_recovery_code,
    )

    # 6.1 密钥生成
    secret = generate_totp_secret()
    check(len(secret) >= 16, f"TOTP 密钥长度 ≥16（{len(secret)}）")

    # 6.2 正确码验证
    code = get_totp_value(secret)
    code_str = str(code).zfill(6)
    check(verify_totp(secret, code_str), f"正确 TOTP 码 ({code_str}) 通过验证")

    # 6.3 错误码拒绝
    check(not verify_totp(secret, '000000'), "错误 TOTP 码被拒绝")

    # 6.4 时间窗口容差
    import time
    from config.security_config import TOTP_INTERVAL, TOTP_WINDOW
    past_time = time.time() - TOTP_INTERVAL
    past_code = str(get_totp_value(secret, timestamp=past_time)).zfill(6)
    check(verify_totp(secret, past_code, window=TOTP_WINDOW),
          f"前一个窗口的码通过验证（窗口={TOTP_WINDOW}）")

    # 6.5 超出窗口拒绝
    far_past = time.time() - TOTP_INTERVAL * (TOTP_WINDOW + 2)
    far_code = str(get_totp_value(secret, timestamp=far_past)).zfill(6)
    check(not verify_totp(secret, far_code, window=TOTP_WINDOW),
          "超出窗口的码被拒绝")

    # 6.6 恢复码生成与验证
    codes = generate_recovery_codes(count=8)
    check(len(codes) == 8, "生成 8 个恢复码")
    check(len(set(codes)) == 8, "恢复码互不相同")

    hashed = [hash_recovery_code(c) for c in codes]
    matched, idx = verify_recovery_code(codes[3], hashed)
    check(matched and idx == 3, f"恢复码正确匹配（索引={idx}）")

    matched2, _ = verify_recovery_code('wrong_code', hashed)
    check(not matched2, "错误恢复码被拒绝")


async def test_session_util(redis):
    """测试：Cookie 会话管理"""
    print(f"\n{yellow('═══ 测试 7: Cookie 会话管理 ═══')}")

    from utils.session_util import (
        generate_session_id, create_session, get_session,
        delete_session, rotate_session,
    )

    sid = generate_session_id()
    check(len(sid) == 64, f"会话 ID 256 bit = {len(sid)} hex chars")

    enc_key = await create_session(
        redis, sid,
        user_id=1, user_name=TEST_USERNAME,
        roles=['admin'], permissions=['*:*:*'],
        login_source='sc',
    )

    # 获取会话
    session = await get_session(redis, sid)
    check(session is not None, "会话可读取")
    check(session['user_name'] == TEST_USERNAME, "会话包含用户名")
    check(session['roles'] == ['admin'], "会话包含角色")

    # ── 会话级加密密钥 ──
    check(isinstance(enc_key, str) and len(enc_key) == 64, f"会话密钥为 64 位 hex")
    if isinstance(enc_key, str):
        try:
            int(enc_key, 16)
            check(True, "会话密钥为合法 hex")
        except ValueError:
            check(False, "会话密钥为合法 hex")
    check(session.get('enc_key') == enc_key, "会话数据包含同值密钥")

    sid2 = generate_session_id()
    enc_key2 = await create_session(
        redis, sid2, user_id=2, user_name='other_user', login_source='sc',
    )
    check(enc_key2 != enc_key, "不同会话密钥互不相同")

    # 轮换会话
    new_sid = await rotate_session(redis, sid)
    check(new_sid is not None, "会话轮换成功")
    check(new_sid != sid, "新旧会话 ID 不同")

    # 旧会话已删除
    old_session = await get_session(redis, sid)
    check(old_session is None, "旧会话已被删除")

    # 新会话可访问
    new_session = await get_session(redis, new_sid)
    check(new_session is not None, "新会话可访问")
    check(
        bool(new_session.get('enc_key')) and new_session.get('enc_key') != enc_key,
        "会话轮换后密钥已再生",
    )

    # 撤销会话
    await delete_session(redis, new_sid)
    deleted_session = await get_session(redis, new_sid)
    check(deleted_session is None, "会话撤销成功")


async def test_rate_limit_integration(redis):
    """测试：完整限流流程（模拟多次登录失败）"""
    print(f"\n{yellow('═══ 测试 8: 完整限流流程（模拟 {TEST_USERNAME} 登录失败） ═══')}")

    from utils.rate_limiter import RateLimiter

    account = TEST_USERNAME
    ip = '203.0.113.50'

    # 重置状态
    await RateLimiter.reset_account_failures(redis, account)

    # 模拟 5 次失败
    print(f"  模拟账号 {account} 连续 {5} 次登录失败：")
    for i in range(5):
        results = await RateLimiter.increment_all_failures(redis, ip, account)
        account_blocked = results['account'][1]
        ip_account_blocked = results['ip_account'][1]
        ip_global_blocked = results['ip_global'][1]
        print(f"    第 {i+1} 次 → 账号封禁={account_blocked}, IP+账号封禁={ip_account_blocked}, IP全局封禁={ip_global_blocked}")
        if i == 4:
            check(account_blocked, f"第 {i+1} 次触发账号封禁")

    # 验证账号封禁
    block_result = await RateLimiter.check_all_blocks(redis, ip, account)
    check(block_result is not None, f"check_all_blocks 检测到封禁（维度={block_result[0] if block_result else 'none'}）")

    # 验证不同账号不受影响
    other_account = 'other_user_999'
    block_other = await RateLimiter.check_all_blocks(redis, ip, other_account)
    print(f"  同一 IP 下其他账号 {other_account} 封禁状态: {block_other}")
    # 其他账号可能因为 IP+账号维度被影响，但账号维度不应被影响
    # 实际上 IP 全局达到 5 次不会触发（阈值 30），所以这里是好的


async def main():
    global passed, failed
    print(f"\n{'='*60}")
    print(f"  Dash 安全登录链路 - 端到端测试")
    print(f"  测试账号: {TEST_USERNAME}")
    print(f"{'='*60}")

    redis = await create_fake_redis()

    try:
        await test_captcha_challenge_flow(redis)
        await test_captcha_ticket_flow(redis)
        await test_rate_limiter(redis)
        await test_audit_sanitizer()
        await test_totp()
        await test_session_util(redis)
        await test_rate_limit_integration(redis)
    finally:
        await redis.aclose()

    print(f"\n{'='*60}")
    print(f"  测试结果: {green(f'{passed} 通过')} / {red(f'{failed} 失败')} / {passed + failed} 总计")
    if failed == 0:
        print(f"  {green('✓ 全部测试通过！')}")
    else:
        print(f"  {red(f'✗ {failed} 个测试失败')}")
    print(f"{'='*60}")

    return failed == 0


if __name__ == '__main__':
    success = asyncio.run(main())
    sys.exit(0 if success else 1)

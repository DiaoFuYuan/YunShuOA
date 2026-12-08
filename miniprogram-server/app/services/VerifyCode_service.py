import os
import json
import logging
import time

logger = logging.getLogger(__name__)


def _mask_phone(phone: str) -> str:
    text = (phone or "").strip()
    if len(text) < 7:
        return text
    return f"{text[:3]}****{text[-4:]}"


def create_client():
    access_key_id = os.getenv("ALIBABA_CLOUD_ACCESS_KEY_ID")
    access_key_secret = os.getenv("ALIBABA_CLOUD_ACCESS_KEY_SECRET")

    if not access_key_id or not access_key_secret:
        raise ValueError(
            "ALIBABA_CLOUD_ACCESS_KEY_ID and ALIBABA_CLOUD_ACCESS_KEY_SECRET must be set"
        )

    from alibabacloud_dypnsapi20170525.client import Client as Dypnsapi20170525Client
    from alibabacloud_tea_openapi import models as open_api_models

    config = open_api_models.Config(
        access_key_id=access_key_id, access_key_secret=access_key_secret
    )
    config.endpoint = "dypnsapi.aliyuncs.com"
    return Dypnsapi20170525Client(config)


async def send_verify_code(phone_number: str) -> dict:
    from alibabacloud_dypnsapi20170525 import models as dypnsapi_20170525_models
    from alibabacloud_tea_util import models as util_models

    started = time.perf_counter()
    client = create_client()
    sign_name = (os.getenv("ALIBABA_SMS_SIGN_NAME") or "速通互联验证码").strip()
    template_code = (os.getenv("ALIBABA_SMS_TEMPLATE_CODE") or "100001").strip()
    valid_time_seconds = int(os.getenv("ALIBABA_SMS_VALID_TIME_SECONDS") or "120")
    interval_seconds = int(os.getenv("ALIBABA_SMS_INTERVAL_SECONDS") or "1")
    code_length = int(os.getenv("ALIBABA_SMS_CODE_LENGTH") or "4")
    code_type = int(os.getenv("ALIBABA_SMS_CODE_TYPE") or "1")
    template_param_raw = (os.getenv("ALIBABA_SMS_TEMPLATE_PARAM") or "").strip()
    template_param_obj = None
    if template_param_raw:
        try:
            template_param_obj = json.loads(template_param_raw)
        except Exception:
            template_param_obj = None
    if not isinstance(template_param_obj, dict):
        template_param_obj = {
            "code": "##code##",
            "min": str(max(1, valid_time_seconds // 60)),
        }

    send_sms_verify_code_request = dypnsapi_20170525_models.SendSmsVerifyCodeRequest(
        phone_number=phone_number,
        sign_name=sign_name,
        template_code=template_code,
        template_param=json.dumps(template_param_obj, ensure_ascii=False),
        interval=interval_seconds,
        valid_time=valid_time_seconds,
        return_verify_code=True,
        code_type=code_type,
        code_length=code_length,
    )
    runtime = util_models.RuntimeOptions()
    try:
        resp = await client.send_sms_verify_code_with_options_async(
            send_sms_verify_code_request, runtime
        )
        data = resp.to_map()
        code = ((data.get("body") or {}).get("Code")) or data.get("Code")
        elapsed_ms = int((time.perf_counter() - started) * 1000)
        logger.info(
            "send_verify_code ok=%s elapsed_ms=%s phone=%s",
            code == "OK",
            elapsed_ms,
            _mask_phone(phone_number),
        )
        return data
    except Exception as error:
        elapsed_ms = int((time.perf_counter() - started) * 1000)
        logger.error(
            "send_verify_code failed elapsed_ms=%s phone=%s err=%s",
            elapsed_ms,
            _mask_phone(phone_number),
            str(error),
        )
        raise error

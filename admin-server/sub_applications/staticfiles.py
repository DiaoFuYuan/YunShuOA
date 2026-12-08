from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from config.env import UploadConfig
import os


def mount_staticfiles(app: FastAPI):
    """
    挂载静态文件
    """
    app.mount(f'{UploadConfig.UPLOAD_PREFIX}', StaticFiles(directory=f'{UploadConfig.UPLOAD_PATH}'), name='profile')

    # ═══════════════════════════════════════════════════════════════
    # 安全加固（2026-08-05）：移除无鉴权的 xcx_data 静态目录挂载
    #
    # 原因：以下三个 app.mount 将文件目录直接暴露为公开 URL，
    # 未经过任何登录校验 / 权限校验，存在附件越权访问风险。
    #
    # 正确的文件访问应通过以下鉴权接口（Dash 管理后台专用）：
    #   - sc_qjgl → Dash: GET /api/sc/system/sc_qjgl/files/{imgs,video}/{filename}
    #   - sc_ckxs → Dash: GET /api/sc/system/sc_ckxs/files/{app_imgs,wcsb_imgs}/{filename}
    #   - yw_yhzz → Dash: GET /api/yw/system/yw_yhzz/image/{filename}
    # ═══════════════════════════════════════════════════════════════
    #
    # --- 已移除 ---
    # app.mount('/xcx_data/yw/yhzz', ...)   → GET /api/yw/system/yw_yhzz/image/{filename}
    # app.mount('/xcx_data/sc/qjgl', ...)   → GET /api/sc/system/sc_qjgl/files/{imgs,video}/{filename}
    # app.mount('/xcx_data/sc/ckxs', ...)   → GET /api/sc/system/sc_ckxs/files/{app_imgs,wcsb_imgs}/{filename}
    #
    # 注意：目录仍需存在（上传功能依赖），仅移除公开挂载
    # ═══════════════════════════════════════════════════════════════

    # ── 生产环境：前端 SPA 静态文件挂载 ──
    # sc-center
    sc_dist = "/opt/yunshuoa/Dash-FastAPI-Admin-master/dash-fastapi-frontend-sc/dist"
    if os.path.isdir(sc_dist):
        app.mount(
            '/dash/sc-center',
            StaticFiles(directory=sc_dist, html=True),
            name='sc_center_frontend',
        )

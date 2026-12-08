from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware


def add_cors_middleware(app: FastAPI):
    """
    添加跨域中间件

    :param app: FastAPI对象
    :return:
    """
    # 前端页面url
    # WHY: 本地开发时前端 Vite dev server 运行在 5173 端口，需要放行以支持"本地前端 + 远程后端"开发模式
    origins = [
        'http://localhost:8088',
        'http://127.0.0.1:8088',
        'http://localhost:5173',
        'http://127.0.0.1:5173',
    ]

    # 后台api允许跨域
    app.add_middleware(
        CORSMiddleware,
        allow_origins=origins,
        allow_credentials=True,
        allow_methods=['*'],
        allow_headers=['*'],
    )

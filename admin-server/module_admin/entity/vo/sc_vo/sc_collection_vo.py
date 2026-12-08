"""
收集模块（蓝军收集 / 取证收集）公共 Pydantic 视图模型
"""
from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, ConfigDict, Field


class ScCollectionAttachmentModel(BaseModel):
    """附件视图模型（不含真实存储路径，避免路径外泄）"""

    model_config = ConfigDict(from_attributes=True)

    file_id: Optional[str] = Field(default=None, description="附件ID（UUID）")
    name: Optional[str] = Field(default=None, description="展示文件名")
    size: Optional[int] = Field(default=None, description="文件字节数")
    file_type: Optional[str] = Field(default=None, description="分类 image/video/document")
    mime_type: Optional[str] = Field(default=None, description="MIME 类型")
    category: Optional[str] = Field(default=None, description="业务分类 intel/evidence")
    created_at: Optional[datetime] = Field(default=None, description="上传时间")
    # 管理端预览地址（Dash 同源代理接口）
    preview_url: Optional[str] = Field(default=None, description="附件预览地址")


class ScCollectionAttachmentIdsModel(BaseModel):
    """附件ID列表（新增/编辑时提交，用于替换绑定关系）"""

    attachment_file_ids: Optional[List[str]] = Field(
        default=None, description="附件ID列表；不传表示不修改绑定，传空列表表示清空"
    )

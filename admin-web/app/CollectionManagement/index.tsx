import type { CollectionTab } from "../../common/Layout";
import { LjsjPage } from "./LjsjPage";
import { QzsjPage } from "./QzsjPage";
import "./styles.css";

type CollectionManagementProps = {
  /** 当前子项（由侧边栏「收集管理」下的二级菜单决定） */
  activeTab?: CollectionTab;
};

export function CollectionManagement({ activeTab = "ljsj" }: CollectionManagementProps) {
  return (
    <section className="collection-page">
      {activeTab === "ljsj" ? (
        <LjsjPage />
      ) : (
        // key 保证在宣传/办理/违规之间切换时重建页面状态（筛选、分页、表单）
        <QzsjPage evidenceType={activeTab} key={activeTab} />
      )}
    </section>
  );
}

import "./styles.css";

type UnderConstructionProps = {
  /** 栏目名称，用于在副标题中展示，如"团队管理" */
  moduleName?: string;
};

export function UnderConstruction({ moduleName }: UnderConstructionProps) {
  return (
    <section className="under-construction">
      <div className="under-construction__inner">
        <div className="under-construction__icon" aria-hidden="true">
          🏗️
        </div>
        <h1 className="under-construction__title">当前栏目正在建设中</h1>
        {moduleName && (
          <p className="under-construction__module">{moduleName}</p>
        )}
        <p className="under-construction__hint">
          有任何想法建议请联系管理员
        </p>
      </div>
    </section>
  );
}

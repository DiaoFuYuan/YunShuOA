import { useMemo, useRef, useState, type CSSProperties, type DragEvent } from "react";
import { Icon } from "../../common/Icon";
import { DISTRICT_MAP_CARDS, DISTRICT_NAME_TO_CARD_ID, type DistrictMapCard } from "./core/DistrictMapConfig";

export type MapTab = "joined" | "managed" | "all";

export type MapCard = DistrictMapCard;

export const WORKBENCH_TABS = [
  { label: "地图工作台", active: true },
  { label: "数据报表", active: false },
];

const MAP_CARDS: MapCard[] = DISTRICT_MAP_CARDS;
const MAP_CARD_ORDER_STORAGE_KEY = "map-management.card-order";

const MAP_TABS: Array<{ key: MapTab; label: string }> = [
  { key: "joined", label: "我加入的" },
  { key: "managed", label: "我管理的" },
  { key: "all", label: "全部地图" },
];

type MapCatalogProps = {
  activeTab: MapTab;
  onTabChange: (tab: MapTab) => void;
  onOpenMap: (card: MapCard) => void;
  /** 当前用户所属区县名，null 表示管理员（可见全部地图） */
  userDistrict: string | null;
};

function getStoredCardOrder(): string[] {
  try {
    const storedOrder = JSON.parse(localStorage.getItem(MAP_CARD_ORDER_STORAGE_KEY) ?? "[]");
    return Array.isArray(storedOrder)
      ? storedOrder.filter((id): id is string => typeof id === "string")
      : [];
  } catch {
    return [];
  }
}

function reconcileCardOrder(storedOrder: string[]): string[] {
  const availableIds = new Set(MAP_CARDS.map((card) => card.id));
  const knownIds = storedOrder.filter((id, index) =>
    availableIds.has(id) && storedOrder.indexOf(id) === index
  );
  const missingIds = MAP_CARDS
    .map((card) => card.id)
    .filter((id) => !knownIds.includes(id));

  return [...knownIds, ...missingIds];
}

function persistCardOrder(order: string[]) {
  try {
    localStorage.setItem(MAP_CARD_ORDER_STORAGE_KEY, JSON.stringify(order));
  } catch {
    // 浏览器禁用本地存储时，当前页面内仍可正常拖动排序。
  }
}

export function MapCatalog({ activeTab, onTabChange, onOpenMap, userDistrict }: MapCatalogProps) {
  const [cardOrder, setCardOrder] = useState(() => reconcileCardOrder(getStoredCardOrder()));
  const [draggedCardId, setDraggedCardId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const lastDragEndAtRef = useRef(0);

  // ── 按用户区县过滤地图卡片 ──
  const visibleCards = useMemo(() => {
    if (userDistrict === null) return MAP_CARDS; // 管理员：全部可见
    const allowedId = DISTRICT_NAME_TO_CARD_ID[userDistrict];
    if (!allowedId) return MAP_CARDS; // 无法识别的区县也不限制
    return MAP_CARDS.filter((card) => card.id === allowedId);
  }, [userDistrict]);

  const orderedCards = useMemo(() => {
    const cardsById = new Map<string, MapCard>();
    for (const card of visibleCards) {
      cardsById.set(card.id, card);
    }
    return cardOrder.flatMap((id) => {
      const card = cardsById.get(id);
      return card ? [card] : [];
    });
  }, [cardOrder, visibleCards]);

  const handleDragStart = (event: DragEvent<HTMLButtonElement>, cardId: string) => {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", cardId);
    setDraggedCardId(cardId);
  };

  const handleDragOver = (event: DragEvent<HTMLButtonElement>, cardId: string) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (cardId !== draggedCardId) setDropTargetId(cardId);
  };

  const handleDrop = (event: DragEvent<HTMLButtonElement>, targetCardId: string) => {
    event.preventDefault();
    const sourceCardId = draggedCardId ?? event.dataTransfer.getData("text/plain");

    if (sourceCardId && sourceCardId !== targetCardId) {
      setCardOrder((currentOrder) => {
        const nextOrder = [...currentOrder];
        const sourceIndex = nextOrder.indexOf(sourceCardId);
        const targetIndex = nextOrder.indexOf(targetCardId);
        if (sourceIndex < 0 || targetIndex < 0) return currentOrder;

        nextOrder.splice(sourceIndex, 1);
        nextOrder.splice(targetIndex, 0, sourceCardId);
        persistCardOrder(nextOrder);
        return nextOrder;
      });
    }

    setDraggedCardId(null);
    setDropTargetId(null);
  };

  const handleDragEnd = () => {
    lastDragEndAtRef.current = Date.now();
    setDraggedCardId(null);
    setDropTargetId(null);
  };

  const handleOpenMap = (card: MapCard) => {
    if (Date.now() - lastDragEndAtRef.current < 250) return;
    onOpenMap(card);
  };

  return (
    <section className="map-management">
      <div className="map-management__header">
        <div className="map-management__tabs" role="tablist">
          {MAP_TABS.map((tab) => (
            <button
              className={activeTab === tab.key ? "is-active" : ""}
              key={tab.key}
              onClick={() => onTabChange(tab.key)}
              role="tab"
              type="button"
            >
              {tab.label}
            </button>
          ))}
        </div>
        <label className="map-management__search">
          <Icon name="search" />
          <input placeholder="搜索地图" />
        </label>
      </div>

      <div className="map-management__grid">
        <button className="map-card map-card--create" type="button">
          <span className="map-card__icon">
            <Icon name="plus" />
          </span>
          <span className="map-card__label">创建新地图</span>
        </button>

        {orderedCards.map((card) => (
          <button
            aria-label={`${card.title}，可拖动调整位置`}
            className={[
              "map-card",
              draggedCardId === card.id ? "is-dragging" : "",
              dropTargetId === card.id ? "is-drop-target" : "",
            ].filter(Boolean).join(" ")}
            draggable
            key={card.id}
            onClick={() => handleOpenMap(card)}
            onDragEnd={handleDragEnd}
            onDragLeave={() => {
              if (dropTargetId === card.id) setDropTargetId(null);
            }}
            onDragOver={(event) => handleDragOver(event, card.id)}
            onDragStart={(event) => handleDragStart(event, card.id)}
            onDrop={(event) => handleDrop(event, card.id)}
            title="拖动调整位置，点击进入地图"
            type="button"
          >
            <div
              className="map-card__preview"
              style={{ "--map-card-bg": `url("${card.cardImage}")` } as CSSProperties}
            >
              <span className="map-card__scope">{card.parentTitle}</span>
              <span className="map-card__stat">
                <strong>{card.markers}</strong>
                <span>标记</span>
              </span>
              <span className="map-card__stat">
                <strong>{card.members}</strong>
                <span>成员</span>
              </span>
            </div>
            <div className="map-card__info">
              <strong>{card.title}</strong>
              <span>创建于 {card.createdAt}</span>
            </div>
            <div className="map-card__actions">
              <Icon name="order" />
              <Icon name="courier" />
              <Icon name="settings" />
              <Icon name="more" />
            </div>
          </button>
        ))}
      </div>
    </section>
  );
}

/**
 * 视频查看器（现场视频 / 收集附件通用）
 *
 * 支持左右旋转 90°、缩放（50% ~ 300%）、旋转后自动等比缩放到容器内完整可见，
 * 并提供一键复位。
 *
 * WHY 用 canvas 渲染而不是给 <video> 加 CSS transform（2026-12-04）
 * ------------------------------------------------------------------
 * 现象：在某些 Windows 显卡/驱动组合下，给 <video> 加 ``rotate(90deg|270deg)``
 *   后画面整片变黑（180° 正常），点击缩放按钮的一瞬间能看到当前帧、随后又黑。
 *
 * 原因：Chromium 会把正在播放的视频交给系统的「视频硬件叠加层」(video
 *   overlay / DirectComposition) 直接贴屏，叠加层只支持轴对齐变换（平移 /
 *   缩放 / 180° 翻转），无法表达 90°/270° 旋转。于是该层被画成默认黑色；
 *   而 transform 动画期间被迫走纹理合成，所以「缩放的一瞬间有画面」。
 *
 * 做法：把 <video> 隐藏（仍负责解码与音频），**旋转和缩放全部在 <canvas> 里
 *   用 drawImage 完成**。canvas 是普通 2D 纹理，不参与 video overlay，
 *   因此在任何显卡/驱动下都能正确显示，也不依赖 GPU 是否支持旋转。
 *
 * 代价：每一帧多一次 drawImage（720p 视频约 1~2ms，可忽略）。
 */
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { Icon } from "../Icon";
import { classNames } from "../../utils/className";

const MIN_SCALE = 0.5;
const MAX_SCALE = 3;

type VideoPreviewPlayerProps = {
  src: string;
  /** 显示在工具条左侧的文件名 */
  name?: string;
  poster?: string;
  className?: string;
  /**
   * 全屏时使用的元素，默认是播放器自身。
   *
   * WHY (2026-12-04): 预览弹窗右侧有「客户信息」对照栏，若只全屏播放器本身，
   * 进全屏后右栏会被排除在外、看不到客户信息。调用方传入包含右栏的容器，
   * 全屏后视频与客户信息仍然并排显示。
   */
  getFullscreenTarget?: () => HTMLElement | null;
};

type Size = { width: number; height: number };

const EMPTY_SIZE: Size = { width: 0, height: 0 };

/** 秒 → mm:ss（超过 1 小时显示 h:mm:ss） */
function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "00:00";
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  return hours > 0
    ? `${hours}:${pad(minutes)}:${pad(secs)}`
    : `${pad(minutes)}:${pad(secs)}`;
}

/** 当前视角参数：交给 RAF 绘制循环读取（避免闭包拿到过期的 state） */
type ViewState = {
  rotation: number;
  scale: number;
  fitScale: number;
  baseWidth: number;
  baseHeight: number;
  /** 画面在容器内的平移量（CSS 像素，相对容器中心；仅放大超出时有意义） */
  offsetX: number;
  offsetY: number;
};

/** 平移偏移 */
type Offset = { x: number; y: number };

const ZERO_OFFSET: Offset = { x: 0, y: 0 };

/** 拖动超过该距离（CSS 像素）才判定为"拖动画布"，否则算点击播放/暂停 */
const DRAG_THRESHOLD = 4;

function clampOffset(value: number, limit: number): number {
  return Math.min(limit, Math.max(-limit, value));
}

export function VideoPreviewPlayer({
  src,
  name,
  poster,
  className,
  getFullscreenTarget,
}: VideoPreviewPlayerProps) {
  const [rotation, setRotation] = useState(0);
  const [scale, setScale] = useState(1);
  /** 放大后画面超出容器时，用鼠标拖动产生的平移 */
  const [offset, setOffset] = useState<Offset>(ZERO_OFFSET);
  const [dragging, setDragging] = useState(false);
  const [stageSize, setStageSize] = useState<Size>(EMPTY_SIZE);
  const [videoSize, setVideoSize] = useState<Size>(EMPTY_SIZE);

  // ── 播放状态（自绘控制条用） ──
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [muted, setMuted] = useState(false);
  const [seeking, setSeeking] = useState(false);
  /** 播放失败提示（编码不支持 / 文件损坏等） */
  const [playError, setPlayError] = useState<string | null>(null);

  const playerRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const rafRef = useRef(0);
  /** 拖动会话状态（pointerdown → pointermove → pointerup） */
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);

  // 容器尺寸变化（窗口缩放 / 弹窗尺寸变化）后重新计算适配比例
  useEffect(() => {
    const element = stageRef.current;
    if (!element) {
      return;
    }
    const update = () => {
      // clientWidth/clientHeight 含内边距，需扣除后才能得到视频真正可用的空间
      const style = window.getComputedStyle(element);
      const paddingX =
        (Number.parseFloat(style.paddingLeft) || 0) +
        (Number.parseFloat(style.paddingRight) || 0);
      const paddingY =
        (Number.parseFloat(style.paddingTop) || 0) +
        (Number.parseFloat(style.paddingBottom) || 0);
      setStageSize({
        height: Math.max(0, element.clientHeight - paddingY),
        width: Math.max(0, element.clientWidth - paddingX),
      });
    };
    update();
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(element);
    window.addEventListener("resize", update);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", update);
    };
  }, []);

  // 切换视频时复位视角与播放状态，避免上一个视频的状态残留
  useEffect(() => {
    setRotation(0);
    setScale(1);
    setOffset(ZERO_OFFSET);
    dragRef.current = null;
    setDragging(false);
    setVideoSize(EMPTY_SIZE);
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setSeeking(false);
    setPlayError(null);
  }, [src]);

  const normalizedRotation = ((rotation % 360) + 360) % 360;
  const isSideways = normalizedRotation % 180 === 90;

  // 未旋转时的基准尺寸：按原始宽高比装进容器
  let baseWidth = 0;
  let baseHeight = 0;
  if (
    stageSize.width > 0 &&
    stageSize.height > 0 &&
    videoSize.width > 0 &&
    videoSize.height > 0
  ) {
    const ratio = videoSize.width / videoSize.height;
    if (stageSize.width / stageSize.height > ratio) {
      baseHeight = stageSize.height;
      baseWidth = baseHeight * ratio;
    } else {
      baseWidth = stageSize.width;
      baseHeight = baseWidth / ratio;
    }
  }

  // 旋转 90°/270° 后视觉宽高互换，需要再等比缩小才能完整显示
  let fitScale = 1;
  if (baseWidth > 0 && baseHeight > 0) {
    const visibleWidth = isSideways ? baseHeight : baseWidth;
    const visibleHeight = isSideways ? baseWidth : baseHeight;
    fitScale = Math.min(
      1,
      stageSize.width / visibleWidth,
      stageSize.height / visibleHeight,
    );
  }

  const rotated = normalizedRotation !== 0;
  const zoomed = Math.abs(scale - 1) > 0.001;
  const hasDuration = Number.isFinite(duration) && duration > 0;

  // ── 平移范围 ──
  // 画面旋转后在**屏幕**上的包围盒宽高（旋转 90/270 时宽高互换）。
  // 只有超出容器的那一半才允许拖动，这样画面永远填满容器、不会拖出空白。
  const totalScale = fitScale * scale;
  const viewWidth = (isSideways ? baseHeight : baseWidth) * totalScale;
  const viewHeight = (isSideways ? baseWidth : baseHeight) * totalScale;
  const maxOffsetX = Math.max(0, (viewWidth - stageSize.width) / 2);
  const maxOffsetY = Math.max(0, (viewHeight - stageSize.height) / 2);
  /** 画面大于容器（且有尺寸）时才可拖动 */
  const pannable = maxOffsetX > 0.5 || maxOffsetY > 0.5;

  // 缩放 / 旋转 / 容器尺寸变化后，把偏移收回到新的合法范围内
  // （例如放大后拖到边缘，再缩小，画面必须回到能完整看到的位置）
  useEffect(() => {
    setOffset((current) => {
      const x = clampOffset(current.x, maxOffsetX);
      const y = clampOffset(current.y, maxOffsetY);
      if (x === current.x && y === current.y) {
        return current; // 引用不变，避免无意义的重渲染
      }
      return { x, y };
    });
  }, [maxOffsetX, maxOffsetY]);

  // ── 绘制循环：读取 ref 中的最新视角参数，逐帧把 video 画到 canvas ──
  // 用 ref 而不是把 state 塞进 RAF 闭包，否则每次 setState 都要重建循环
  const viewRef = useRef<ViewState>({
    rotation: 0,
    scale: 1,
    fitScale: 1,
    baseWidth: 0,
    baseHeight: 0,
    offsetX: 0,
    offsetY: 0,
  });
  useEffect(() => {
    viewRef.current = {
      rotation,
      scale,
      fitScale,
      baseWidth,
      baseHeight,
      offsetX: offset.x,
      offsetY: offset.y,
    };
  }, [rotation, scale, fitScale, baseWidth, baseHeight, offset]);

  // canvas 位图尺寸跟随容器（考虑 devicePixelRatio 保证清晰度）
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (stageSize.width <= 0 || stageSize.height <= 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const nextWidth = Math.max(1, Math.round(stageSize.width * dpr));
    const nextHeight = Math.max(1, Math.round(stageSize.height * dpr));
    if (canvas.width !== nextWidth) canvas.width = nextWidth;
    if (canvas.height !== nextHeight) canvas.height = nextHeight;
  }, [stageSize.width, stageSize.height]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const video = videoRef.current;
    if (!canvas || !video) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = () => Math.min(window.devicePixelRatio || 1, 2);

    const draw = () => {
      rafRef.current = requestAnimationFrame(draw);
      const view = viewRef.current;
      const ratio = dpr();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      // readyState >= 2 表示当前帧数据可用；否则这一帧留空（不画黑块）
      if (
        video.readyState < 2 ||
        !video.videoWidth ||
        view.baseWidth <= 0 ||
        view.baseHeight <= 0
      ) {
        return;
      }

      const drawScale = view.fitScale * view.scale;
      ctx.save();
      // WHY 先 translate 再 rotate：offset 表示「屏幕上的位移」，
      // 这样无论画面旋转到多少度，鼠标往右拖画面就往右走，方向不会拧。
      ctx.translate(
        canvas.width / 2 + view.offsetX * ratio,
        canvas.height / 2 + view.offsetY * ratio,
      );
      ctx.rotate((view.rotation * Math.PI) / 180);
      ctx.scale(drawScale * ratio, drawScale * ratio);
      ctx.drawImage(
        video,
        -view.baseWidth / 2,
        -view.baseHeight / 2,
        view.baseWidth,
        view.baseHeight,
      );
      ctx.restore();
    };

    rafRef.current = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafRef.current);
  }, []);

  function changeScale(nextScale: number) {
    setScale(Math.min(MAX_SCALE, Math.max(MIN_SCALE, nextScale)));
  }

  function rotateBy(degrees: number) {
    setRotation((current) => current + degrees);
  }

  function resetView() {
    setRotation(0);
    setScale(1);
    setOffset(ZERO_OFFSET);
  }

  // ── 画面拖动：按住不放移动鼠标，平移放大后超出容器的部分 ──
  function handlePointerDown(event: ReactPointerEvent<HTMLCanvasElement>) {
    // 鼠标只响应左键；触摸/手写笔没有 button 语义，正常走
    if (event.pointerType === "mouse" && event.button !== 0) return;
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: offset.x,
      originY: offset.y,
      moved: false,
    };
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLCanvasElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;

    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;

    if (!drag.moved) {
      // 未超过阈值先不动：既避免手抖把点击变成拖动，也避免误触发播放/暂停
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      drag.moved = true;
      setDragging(true);
      // 捕获指针：鼠标移出画布范围后仍能继续收到 pointermove
      event.currentTarget.setPointerCapture(event.pointerId);
    }

    // 用函数式更新：拖到边界后值不再变化时返回原引用，避免每帧重渲染
    setOffset((current) => {
      const x = clampOffset(drag.originX + dx, maxOffsetX);
      const y = clampOffset(drag.originY + dy, maxOffsetY);
      if (x === current.x && y === current.y) {
        return current;
      }
      return { x, y };
    });
    event.preventDefault();
  }

  function handlePointerUp(event: ReactPointerEvent<HTMLCanvasElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;

    if (drag.moved) {
      setDragging(false);
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      return; // 拖动结束，不当作点击
    }

    // 没有移动 → 点击画面：播放 / 暂停
    void togglePlay();
  }

  function handlePointerCancel(event: ReactPointerEvent<HTMLCanvasElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (drag.moved) setDragging(false);
  }

  async function togglePlay() {
    const video = videoRef.current;
    if (!video) return;
    setPlayError(null);
    if (video.paused) {
      try {
        await video.play();
      } catch {
        setPlayError("视频无法播放，可能是编码不受支持或文件已损坏");
      }
    } else {
      video.pause();
    }
  }

  function seekTo(value: number) {
    const video = videoRef.current;
    setCurrentTime(value);
    if (video && Number.isFinite(video.duration)) {
      video.currentTime = value;
    }
  }

  function toggleMute() {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    setMuted(video.muted);
  }

  async function toggleFullscreen() {
    // 优先用调用方指定的容器（会把右侧客户信息一起带进全屏）
    const target = getFullscreenTarget?.() ?? playerRef.current;
    if (!target) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await target.requestFullscreen();
      }
    } catch {
      /* 浏览器拒绝全屏（权限 / 用户手势）时静默忽略 */
    }
  }

  return (
    <div
      className={classNames("video-preview-player", className)}
      ref={playerRef}
    >
      {/* ── 工具条：缩放 / 旋转 / 复位（不参与旋转，始终正向） ── */}
      <div className="video-preview-player__toolbar">
        <div className="video-preview-player__status">
          <span className="video-preview-player__badge">视频</span>
          {name ? (
            <span className="video-preview-player__name" title={name}>
              {name}
            </span>
          ) : null}
          <span className="video-preview-player__hint">
            {rotated ? `已旋转 ${normalizedRotation}°` : "可左右旋转 90°"}
            {pannable ? " · 可拖动画面" : ""}
          </span>
        </div>
        <div
          aria-label="视频缩放和旋转"
          className="video-preview-player__controls"
        >
          <button
            aria-label="缩小视频"
            disabled={scale <= MIN_SCALE}
            onClick={() => changeScale(scale - 0.25)}
            title="缩小"
            type="button"
          >
            <Icon aria-hidden name="zoomOut" size={15} />
          </button>
          <span
            aria-label={`当前缩放比例 ${Math.round(scale * 100)}%`}
            className="video-preview-player__scale"
          >
            {Math.round(scale * 100)}%
          </span>
          <button
            aria-label="放大视频"
            disabled={scale >= MAX_SCALE}
            onClick={() => changeScale(scale + 0.25)}
            title="放大"
            type="button"
          >
            <Icon aria-hidden name="zoomIn" size={15} />
          </button>
          <span aria-hidden className="video-preview-player__divider" />
          <button
            aria-label="向左旋转视频"
            onClick={() => rotateBy(-90)}
            title="向左旋转 90°"
            type="button"
          >
            <Icon aria-hidden name="rotateLeft" size={15} />
          </button>
          <button
            aria-label="向右旋转视频"
            onClick={() => rotateBy(90)}
            title="向右旋转 90°"
            type="button"
          >
            <Icon aria-hidden name="rotateRight" size={15} />
          </button>
          <span aria-hidden className="video-preview-player__divider" />
          <button
            aria-label="重置视频视角"
            disabled={!rotated && !zoomed}
            onClick={resetView}
            title="重置视角"
            type="button"
          >
            <Icon aria-hidden name="refresh" size={15} />
          </button>
        </div>
      </div>

      {/* ── 画面区：canvas 负责显示（旋转 / 缩放），video 只负责解码 ── */}
      <div className="video-preview-player__stage" ref={stageRef}>
        <canvas
          aria-label={pannable ? "视频画面（按住可拖动视野）" : "视频画面"}
          className={classNames(
            "video-preview-player__canvas",
            pannable && "is-pannable",
            dragging && "is-dragging",
          )}
          onPointerCancel={handlePointerCancel}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          ref={canvasRef}
          role="img"
          // 可拖动时禁止触摸默认手势，否则手机上会被当成滚动页面
          style={pannable ? { touchAction: "none" } : undefined}
        />
        {/*
          WHY 不用 display:none：部分浏览器会因此暂停解码，canvas 取不到新帧。
          1px + 透明 + pointer-events:none 仍保持解码且不干扰布局。
        */}
        <video
          className="video-preview-player__video-source"
          muted={muted}
          onDurationChange={(event) =>
            setDuration(event.currentTarget.duration || 0)
          }
          onEnded={() => setPlaying(false)}
          onError={() => setPlayError("视频加载失败，文件可能已损坏或已过期")}
          onLoadedMetadata={(event) => {
            const element = event.currentTarget;
            setVideoSize({
              height: element.videoHeight || 0,
              width: element.videoWidth || 0,
            });
            setDuration(element.duration || 0);
          }}
          onPause={() => setPlaying(false)}
          onPlay={() => setPlaying(true)}
          onTimeUpdate={(event) => {
            // 拖动进度条时不被 timeupdate 覆盖，否则滑块会跳回
            if (!seeking) setCurrentTime(event.currentTarget.currentTime || 0);
          }}
          playsInline
          poster={poster}
          preload="auto"
          ref={videoRef}
          src={src}
        />

        {playError ? (
          <div className="video-preview-player__error" role="status">
            {playError}
          </div>
        ) : null}
      </div>

      {/* ── 播放控制条：位于画面区之外，任何角度下都保持正向 ── */}
      <div className="video-preview-player__bar">
        <button
          aria-label={playing ? "暂停" : "播放"}
          className="video-preview-player__play"
          onClick={() => void togglePlay()}
          type="button"
        >
          <Icon aria-hidden name={playing ? "pause" : "play"} size={17} />
        </button>

        <span className="video-preview-player__time">
          {formatTime(currentTime)} / {formatTime(duration)}
        </span>

        <input
          aria-label="播放进度"
          className="video-preview-player__progress"
          disabled={!hasDuration}
          max={hasDuration ? duration : 1}
          min={0}
          onChange={(event) => seekTo(Number(event.target.value))}
          onPointerDown={() => setSeeking(true)}
          onPointerUp={() => setSeeking(false)}
          onKeyDown={() => setSeeking(true)}
          onKeyUp={() => setSeeking(false)}
          step={0.1}
          style={
            hasDuration
              ? ({
                  "--video-progress": `${(currentTime / duration) * 100}%`,
                } as CSSProperties)
              : undefined
          }
          type="range"
          value={hasDuration ? Math.min(currentTime, duration) : 0}
        />

        <button
          aria-label={muted ? "取消静音" : "静音"}
          className="video-preview-player__icon-button"
          onClick={toggleMute}
          title={muted ? "取消静音" : "静音"}
          type="button"
        >
          <Icon aria-hidden name={muted ? "volumeOff" : "volume"} size={16} />
        </button>

        <button
          aria-label="全屏播放"
          className="video-preview-player__icon-button"
          onClick={() => void toggleFullscreen()}
          title="全屏"
          type="button"
        >
          <Icon aria-hidden name="expand" size={16} />
        </button>
      </div>
    </div>
  );
}

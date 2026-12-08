import { LockKeyhole, UserRound } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import {
  getCaptchaChallenge,
  getToken,
  login as loginApi,
  type MfaChallenge,
  setToken,
  verifyClickCaptcha,
  verifySlideCaptcha,
} from "../Api/LoginApi";
import { MfaDialog } from "./MfaDialog";
import { SecureClickCaptcha } from "./SecureClickCaptcha";
import { SlidePuzzleCaptcha } from "./SlidePuzzleCaptcha";
import type { CaptchaPoint } from "./clickCaptcha";
import {
  isSlideCaptcha,
  requireCaptchaChallenge,
  type CaptchaChallenge,
} from "./slideCaptcha";
import "./styles.css";
import { img, loginBg } from "../../utils/assetPath";

const BRAND_ARTWORK = img("guanlan-white-text-transparent.png");
const FORM_LOGO = img("logo.png");
const LOGIN_BG_PATH = loginBg("").replace(/\/$/, "") + "/";
const CLOUD_TEXTURE = loginBg("cloud-texture.png");

const LEGACY_SCRIPT_URLS = [
  `${LOGIN_BG_PATH}ThreeWebGL.js`,
  `${LOGIN_BG_PATH}ThreeExtras.js`,
  `${LOGIN_BG_PATH}Detector.js`,
  `${LOGIN_BG_PATH}RequestAnimationFrame.js`,
] as const;

const VERTEX_SHADER =
  "varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }";

const FRAGMENT_SHADER =
  "uniform sampler2D map; uniform vec3 fogColor; uniform float fogNear; uniform float fogFar; varying vec2 vUv; void main() { float depth = gl_FragCoord.z / gl_FragCoord.w; float fogFactor = smoothstep( fogNear, fogFar, depth ); gl_FragColor = texture2D( map, vUv ); gl_FragColor.w *= pow( gl_FragCoord.z, 20.0 ); gl_FragColor = mix( gl_FragColor, vec4( fogColor, gl_FragColor.w ), fogFactor ); }";

const CAPTCHA_CACHE_SAFETY_MS = 15_000;
const CAPTCHA_PREFETCH_DELAY_MS = 450;

type CachedCaptchaChallenge = {
  challenge: CaptchaChallenge;
  expiresAt: number;
};

let cachedCaptchaChallenge: CachedCaptchaChallenge | null = null;
let captchaChallengePromise: Promise<CaptchaChallenge> | null = null;

function clearCaptchaChallengeCache() {
  cachedCaptchaChallenge = null;
  captchaChallengePromise = null;
}

async function loadCaptchaChallenge(options: { force?: boolean } = {}) {
  const now = Date.now();

  if (!options.force && cachedCaptchaChallenge && cachedCaptchaChallenge.expiresAt > now) {
    return cachedCaptchaChallenge.challenge;
  }

  if (options.force) {
    clearCaptchaChallengeCache();
  } else if (captchaChallengePromise) {
    return captchaChallengePromise;
  }

  captchaChallengePromise = getCaptchaChallenge()
    .then((captcha) => {
      const secureChallenge = requireCaptchaChallenge(captcha);
      cachedCaptchaChallenge = {
        challenge: secureChallenge,
        expiresAt: Date.now() + Math.max(0, secureChallenge.expiresIn * 1_000 - CAPTCHA_CACHE_SAFETY_MS),
      };
      return secureChallenge;
    })
    .catch((error) => {
      clearCaptchaChallengeCache();
      throw error;
    })
    .finally(() => {
      captchaChallengePromise = null;
    });

  return captchaChallengePromise;
}

type LoginPageProps = {
  onLogin: (userHint?: string) => void;
};

type LegacyRuntime = Window & {
  Detector?: {
    webgl?: boolean;
    addGetWebGLMessage?: () => void;
  };
  THREE?: any;
  GeometryUtils?: {
    merge: (geometry: unknown, mesh: unknown) => void;
  };
};

function loadLegacyScript(src: string) {
  return new Promise<void>((resolve, reject) => {
    const existingScript = document.querySelector<HTMLScriptElement>(
      `script[data-login-webgl="${src}"]`,
    );

    if (existingScript?.dataset.loaded === "true") {
      resolve();
      return;
    }

    if (existingScript) {
      existingScript.addEventListener("load", () => resolve(), { once: true });
      existingScript.addEventListener("error", () => reject(new Error(`Failed to load ${src}`)), {
        once: true,
      });
      return;
    }

    const script = document.createElement("script");
    script.async = false;
    script.dataset.loaded = "false";
    script.dataset.loginWebgl = src;
    script.src = src;
    script.onload = () => {
      script.dataset.loaded = "true";
      resolve();
    };
    script.onerror = () => reject(new Error(`Failed to load ${src}`));
    document.body.appendChild(script);
  });
}

export function LoginPage({ onLogin }: LoginPageProps) {
  const [account, setAccount] = useState("");
  const [password, setPassword] = useState("");
  const [captchaChallenge, setCaptchaChallenge] = useState<CaptchaChallenge | null>(null);
  const [captchaMode, setCaptchaMode] = useState<"slide_puzzle" | "click_order">("slide_puzzle");
  const [captchaTicket, setCaptchaTicket] = useState("");
  const [isCaptchaDialogOpen, setIsCaptchaDialogOpen] = useState(false);
  const [continueLoginAfterCaptcha, setContinueLoginAfterCaptcha] = useState(false);
  const [isCaptchaLoading, setIsCaptchaLoading] = useState(false);
  const [isAuthenticating, setIsAuthenticating] = useState(false);
  const [mfaChallenge, setMfaChallenge] = useState<MfaChallenge | null>(null);
  const [error, setError] = useState("");
  const pageRef = useRef<HTMLElement>(null);
  const webglRef = useRef<HTMLDivElement>(null);
  const refreshCaptcha = async (options: { clearError?: boolean; force?: boolean } = {}) => {
    setIsCaptchaLoading(true);
    try {
      const secureChallenge = await loadCaptchaChallenge({ force: options.force });
      setCaptchaChallenge(secureChallenge);
      setCaptchaMode(secureChallenge.type);
      setCaptchaTicket("");
      if (options.clearError !== false) {
        setError("");
      }
    } catch (err: any) {
      setCaptchaChallenge(null);
      setCaptchaTicket("");
      setError(err?.message || "验证码获取失败，请稍后重试");
    } finally {
      setIsCaptchaLoading(false);
    }
  };

  const authenticate = async (ticket: string) => {
    const existingToken = getToken();
    if (existingToken) {
      setToken(null);
    }

    setIsAuthenticating(true);
    setError("");

    try {
      const outcome = await loginApi({
        username: account.trim(),
        password,
        captchaTicket: ticket,
      });

      if (outcome.status === "mfa_required") {
        setPassword("");
        setMfaChallenge(outcome.challenge);
        return;
      }

      // 新规范优先使用后端签发的 HttpOnly Cookie；JWT 仅作为旧客户端兼容返回值，
      // 不再写入浏览器持久存储。
      setToken(null);
      clearCaptchaChallengeCache();
      setCaptchaChallenge(null);
      setCaptchaTicket("");
      onLogin(account.trim());
    } catch (err: any) {
      setCaptchaTicket("");
      setError(err?.message || "登录失败，请检查账号密码");
      void refreshCaptcha({ clearError: false, force: true });
    } finally {
      setIsAuthenticating(false);
      setContinueLoginAfterCaptcha(false);
    }
  };

  const handleClickCaptchaVerify = async (points: CaptchaPoint[]) => {
    if (!captchaChallenge || isSlideCaptcha(captchaChallenge)) {
      throw new Error("安全验证挑战尚未加载");
    }
    const ticket = await verifyClickCaptcha(captchaChallenge.challengeId, points);
    clearCaptchaChallengeCache();
    setCaptchaTicket(ticket);
    setError("");
    if (continueLoginAfterCaptcha) {
      void authenticate(ticket);
    }
  };

  const handleSlideCaptchaVerify = async (
    offset: number,
    track: Array<{ x: number; y: number; t: number }>,
  ) => {
    if (!captchaChallenge || !isSlideCaptcha(captchaChallenge)) {
      throw new Error("安全验证挑战尚未加载");
    }
    const ticket = await verifySlideCaptcha(captchaChallenge.challengeId, offset, track);
    clearCaptchaChallengeCache();
    setCaptchaTicket(ticket);
    setError("");
    if (continueLoginAfterCaptcha) {
      void authenticate(ticket);
    }
  };

  useEffect(() => {
    const rootElement = pageRef.current;
    const webglElement = webglRef.current;
    if (!rootElement || !webglElement) return;

    let isDisposed = false;
    let animationFrameId = 0;
    let cleanupRenderer: (() => void) | undefined;

    const initLegacyClouds = async () => {
      try {
        await Promise.all(LEGACY_SCRIPT_URLS.map((src) => loadLegacyScript(src)));
      } catch (error) {
        console.error("登录页云层资源加载失败", error);
        return;
      }

      if (isDisposed) return;

      const runtime = window as LegacyRuntime;
      const detector = runtime.Detector;
      const THREE = runtime.THREE;
      const geometryUtils = runtime.GeometryUtils ?? runtime.THREE?.GeometryUtils;

      if (!detector?.webgl || !THREE || !geometryUtils?.merge) {
        detector?.addGetWebGLMessage?.();
        return;
      }

      const gradientCanvas = document.createElement("canvas");
      gradientCanvas.width = window.innerWidth;
      gradientCanvas.height = window.innerHeight;
      const gradientContext = gradientCanvas.getContext("2d");

      if (gradientContext) {
        const gradient = gradientContext.createLinearGradient(0, 0, 0, gradientCanvas.height);
        gradient.addColorStop(0, "#1e4877");
        gradient.addColorStop(0.5, "#4584b4");
        gradientContext.fillStyle = gradient;
        gradientContext.fillRect(0, 0, gradientCanvas.width, gradientCanvas.height);
        rootElement.style.background = `url(${gradientCanvas.toDataURL("image/png")})`;
      }

      const camera = new THREE.Camera(30, window.innerWidth / window.innerHeight, 1, 3000);
      camera.position.z = 6000;

      const scene = new THREE.Scene();
      const geometry = new THREE.Geometry();
      const texture = THREE.ImageUtils.loadTexture(CLOUD_TEXTURE);
      texture.magFilter = THREE.LinearMipMapLinearFilter;
      texture.minFilter = THREE.LinearMipMapLinearFilter;

      const fog = new THREE.Fog(0x4584b4, -100, 3000);
      const material = new THREE.MeshShaderMaterial({
        uniforms: {
          map: { type: "t", value: 2, texture },
          fogColor: { type: "c", value: fog.color },
          fogNear: { type: "f", value: fog.near },
          fogFar: { type: "f", value: fog.far },
        },
        vertexShader: VERTEX_SHADER,
        fragmentShader: FRAGMENT_SHADER,
        depthTest: false,
      });

      const plane = new THREE.Mesh(new THREE.Plane(64, 64));
      for (let index = 0; index < 8000; index += 1) {
        plane.position.x = Math.random() * 1000 - 500;
        plane.position.y = -Math.random() * Math.random() * 200 - 15;
        plane.position.z = index;
        plane.rotation.z = Math.random() * Math.PI;
        plane.scale.x = plane.scale.y = Math.random() * Math.random() * 1.5 + 0.5;
        geometryUtils.merge(geometry, plane);
      }

      let mesh = new THREE.Mesh(geometry, material);
      scene.addObject(mesh);
      mesh = new THREE.Mesh(geometry, material);
      mesh.position.z = -8000;
      scene.addObject(mesh);

      const renderer = new THREE.WebGLRenderer({ antialias: false });
      renderer.setSize(window.innerWidth, window.innerHeight);
      webglElement.innerHTML = "";
      webglElement.appendChild(renderer.domElement);

      let mouseX = 0;
      let mouseY = 0;
      const startTime = Date.now();

      const onDocumentMouseMove = (event: MouseEvent) => {
        mouseX = (event.clientX - window.innerWidth / 2) * 0.25;
        mouseY = (event.clientY - window.innerHeight / 2) * 0.15;
      };

      const onWindowResize = () => {
        camera.aspect = window.innerWidth / window.innerHeight;
        camera.updateProjectionMatrix();
        renderer.setSize(window.innerWidth, window.innerHeight);
      };

      const render = () => {
        const position = ((Date.now() - startTime) * 0.03) % 8000;
        camera.position.x += (mouseX - camera.target.position.x) * 0.01;
        camera.position.y += (-mouseY - camera.target.position.y) * 0.01;
        camera.position.z = -position + 8000;
        camera.target.position.x = camera.position.x;
        camera.target.position.y = camera.position.y;
        camera.target.position.z = camera.position.z - 1000;
        renderer.render(scene, camera);
        animationFrameId = window.requestAnimationFrame(render);
      };

      document.addEventListener("mousemove", onDocumentMouseMove, false);
      window.addEventListener("resize", onWindowResize, false);
      animationFrameId = window.requestAnimationFrame(render);

      cleanupRenderer = () => {
        document.removeEventListener("mousemove", onDocumentMouseMove, false);
        window.removeEventListener("resize", onWindowResize, false);
        window.cancelAnimationFrame(animationFrameId);
        renderer.domElement.remove();
      };
    };

    void initLegacyClouds();

    return () => {
      isDisposed = true;
      cleanupRenderer?.();
    };
  }, []);

  useEffect(() => {
    if (!account.trim() || !password.trim() || captchaChallenge || captchaTicket || isAuthenticating) return;

    let cancelled = false;
    const timer = window.setTimeout(() => {
      void loadCaptchaChallenge()
        .then((secureChallenge) => {
          if (!cancelled) {
            setCaptchaChallenge((current) => current ?? secureChallenge);
            setCaptchaMode(secureChallenge.type);
          }
        })
        .catch(() => {
          // 预加载失败不展示错误，避免用户还没点击登录就看到后端错误。
        });
    }, CAPTCHA_PREFETCH_DELAY_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [account, captchaTicket, captchaChallenge, isAuthenticating, password]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (!account.trim()) {
      window.alert("请输入您的账号");
      return;
    }

    if (!password.trim()) {
      window.alert("请输入密码");
      return;
    }

    if (!captchaTicket) {
      setContinueLoginAfterCaptcha(true);
      setError("");
      setIsCaptchaDialogOpen(true);
      if (!captchaChallenge) {
        void refreshCaptcha();
      }
      return;
    }

    void authenticate(captchaTicket);
  };

  const handleMfaComplete = (_token: string) => {
    setToken(null);
    setMfaChallenge(null);
    clearCaptchaChallengeCache();
    setCaptchaChallenge(null);
    setCaptchaTicket("");
    onLogin(account.trim());
  };

  const handleMfaCancel = () => {
    setMfaChallenge(null);
    setError("二次验证已取消，请重新登录");
    void refreshCaptcha({ clearError: false, force: true });
  };

  return (
    <main ref={pageRef} className="health-login-page">
      <div ref={webglRef} className="health-login-webgl" aria-hidden="true" />
      <section className="health-login-card" aria-label="系统登录">
        <aside className="health-login-brand" aria-label="云枢观澜">
          <div
            className="health-login-brand__content"
            aria-hidden="true"
            style={{ backgroundImage: `url(${BRAND_ARTWORK})` }}
          />
          <p className="health-login-brand__motto">观水有术，必观其澜</p>
        </aside>

        <form className="health-login-form" noValidate onSubmit={handleSubmit}>
          <header className="health-login-heading">
            <img className="health-login-heading__logo" src={FORM_LOGO} alt="云枢 OA" />
            <div className="health-login-heading__copy">
              <h1>管理员登录</h1>
              <p>全域异网寻拓触客作战平台</p>
            </div>
          </header>

          <div className="health-login-fields">
            <label className="health-login-field">
              <UserRound aria-hidden="true" size={20} strokeWidth={1.6} />
              <span className="sr-only">账号</span>
              <input
                autoComplete="username"
                maxLength={64}
                name="login"
                placeholder="请输入账号"
                type="text"
                value={account}
                onChange={(event) => setAccount(event.target.value)}
              />
            </label>

            <label className="health-login-field">
              <LockKeyhole aria-hidden="true" size={20} strokeWidth={1.6} />
              <span className="sr-only">密码</span>
              <input
                autoComplete="current-password"
                maxLength={128}
                name="pwd"
                placeholder="密码"
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </label>

          </div>

          <div className="health-login-options health-login-options--end">
            <button
              type="button"
              className="health-login-forgot"
              onClick={() => window.alert("请联系系统管理员重置密码")}
            >
              忘记密码
            </button>
          </div>

          {error && <div className="health-login-error" role="alert">{error}</div>}

          <button
            className="health-login-submit"
            type="submit"
            disabled={
              isAuthenticating ||
              isCaptchaLoading
            }
          >
            {isAuthenticating ? "认证中..." : isCaptchaLoading ? "加载验证中..." : "登 录"}
          </button>
          <p className="health-login-account-tip">
            没有账号？请向管理员申请。
          </p>
        </form>
      </section>
      <footer className="health-login-copyright">
        © 2026 元工作室（diaofuyuan）. All rights reserved.
      </footer>
      {mfaChallenge && (
        <MfaDialog
          challenge={mfaChallenge}
          onCancel={handleMfaCancel}
          onComplete={handleMfaComplete}
        />
      )}
      {isCaptchaDialogOpen && captchaMode === "click_order" && (
        <SecureClickCaptcha
          challenge={isSlideCaptcha(captchaChallenge) ? null : captchaChallenge}
          loading={isCaptchaLoading}
          open={isCaptchaDialogOpen}
          onOpenChange={(open) => {
            setIsCaptchaDialogOpen(open);
            if (!open) {
              setContinueLoginAfterCaptcha(false);
            }
          }}
          onRefresh={() => refreshCaptcha({ force: true })}
          onVerify={handleClickCaptchaVerify}
        />
      )}
      {isCaptchaDialogOpen && captchaMode === "slide_puzzle" && (
        <SlidePuzzleCaptcha
          challenge={isSlideCaptcha(captchaChallenge) ? captchaChallenge : null}
          loading={isCaptchaLoading}
          open={isCaptchaDialogOpen}
          onOpenChange={(open) => {
            setIsCaptchaDialogOpen(open);
            if (!open) {
              setContinueLoginAfterCaptcha(false);
            }
          }}
          onRefresh={() => refreshCaptcha({ force: true })}
          onVerify={handleSlideCaptchaVerify}
        />
      )}
    </main>
  );
}

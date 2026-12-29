import {
  Alert, AlertDescription, AlertIcon, Box, Button, Flex, FormControl,
  IconButton, Text, VStack, useColorMode,
} from "@chakra-ui/react";
import { ArrowRightOnRectangleIcon, MoonIcon, SunIcon } from "@heroicons/react/24/outline";
import { zodResolver } from "@hookform/resolvers/zod";
import { resetDashboardState } from "contexts/DashboardContext";
import { Input } from "components/Input";
import { FC, useEffect, useRef, useState } from "react";
import { FieldValues, useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router-dom";
import { fetch } from "service/http";
import { removeAuthToken, setAuthToken } from "utils/authStorage";
import { loginErrorMessage } from "utils/loginError";
import { useBranding } from "hooks/useBranding";
import { z } from "zod";
import "./nebula-login.css";
import { useDeviceTilt, TILT_EVENT } from "./nebula/useDeviceTilt";

const schema = z.object({
  username: z.string().min(1, "login.fieldRequired"),
  password: z.string().min(1, "login.fieldRequired"),
});


// Local WebGL galaxy with a Canvas2D fallback; no remote assets.
const Galaxy: FC = () => {
  const ref = useRef<HTMLCanvasElement>(null);
  const webglRef = useRef<HTMLCanvasElement>(null);
  const [webglReady, setWebglReady] = useState(false);
  useEffect(() => {
    let cancelled = false;
    let dispose: (() => void) | undefined;
    import("./nebula/scene").then(({ startGalaxy }) => {
      if (cancelled || !webglRef.current) return;
      dispose = startGalaxy(webglRef.current, ready => { if (!cancelled) setWebglReady(ready); });
    }).catch(() => { if (!cancelled) setWebglReady(false); });
    return () => { cancelled = true; dispose?.(); };
  }, []);
  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    let frame = 0;
    const draw = () => {
      frame = 0;
      const { width, height } = canvas.getBoundingClientRect();
      if (!width || !height) return;
      const dpr = Math.min(window.devicePixelRatio || 1, width < 768 ? 2 : 1.5);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      let seed = 913742;
      const random = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
      };
      const cx = width * .53, cy = height * .48;
      const radius = Math.max(width * .70, height * .87);
      const glow = (x: number, y: number, r: number, color: string) => {
        const g = context.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, color);
        g.addColorStop(1, "transparent");
        context.fillStyle = g;
        context.fillRect(x - r, y - r, r * 2, r * 2);
      };
      context.fillStyle = "#03030c";
      context.fillRect(0, 0, width, height);
      glow(width * .17, height * .18, radius * .77, "rgba(60,25,114,.42)");
      glow(width * .83, height * .71, radius * .67, "rgba(17,44,109,.42)");
      glow(cx, cy, radius * .40, "rgba(115,37,96,.31)");
      const project = (r: number, angle: number, scatter: number) => {
        const x = Math.cos(angle) * r;
        const y = Math.sin(angle) * r * .63 + scatter;
        return [cx + x * .87 - y * .50, cy + x * .50 + y * .87];
      };
      // Diffuse dust clouds follow the spiral rather than filling the screen uniformly.
      for (let i = 0; i < 110; i++) {
        const t = .08 + random() * .85;
        const angle = i % 3 * Math.PI * 2 / 3 + t * 5.3;
        const [x, y] = project(t * radius, angle, (random() - .5) * radius * .10);
        glow(x, y, radius * (.07 + random() * .13),
          i % 4 === 0 ? "rgba(37,76,151,.055)" : "rgba(117,46,168,.065)");
      }
      glow(cx, cy, radius * .12, "rgba(255,154,124,.28)");
      // Distant stars and a denser three-arm spiral.
      for (let i = 0; i < 480; i++) {
        const x = random() * width, y = random() * height;
        const a = .12 + random() * .62;
        context.fillStyle = "rgba(220,225,255," + a + ")";
        const size = random() < .04 ? 1.8 : .45 + random() * .7;
        context.fillRect(x, y, size, size);
      }
      const colors = ["#ae9bff", "#e7bbff", "#769ce9", "#f7b6dc", "#fff0db"];
      const count = width < 600 ? 6000 : 6800;
      for (let i = 0; i < count; i++) {
        const t = Math.pow(random(), 1.35);
        const angle = i % 3 * Math.PI * 2 / 3 + t * 5.3
          + (random() - .5) * (.44 + .55 * t);
        const scatter = (random() - .5) * radius * (.025 + .17 * t);
        const [x, y] = project(t * radius, angle, scatter);
        const bright = random() < .025;
        const size = bright ? 1.6 + random() : .45 + random() * .85;
        context.globalAlpha = .14 + random() * .62;
        context.fillStyle = t < .09 ? colors[4] : colors[Math.floor(random() * 4)];
        context.beginPath();
        context.arc(x, y, size * .5, 0, Math.PI * 2);
        context.fill();
      }
      context.globalAlpha = 1;
    };
    const resize = () => { if (!frame) frame = requestAnimationFrame(draw); };
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();
    return () => { observer.disconnect(); if (frame) cancelAnimationFrame(frame); };
  }, []);
  return <>
    <canvas ref={ref} className="nebula-galaxy" aria-hidden="true" />
    <canvas ref={webglRef} className={webglReady ? "nebula-webgl is-ready" : "nebula-webgl"} aria-hidden="true" />
  </>;
};

export const Login: FC = () => {
  useBranding();
  const ringRef = useRef<HTMLDivElement>(null);
  const { permission, enable } = useDeviceTilt();
  useEffect(() => {
    const ring = ringRef.current;
    if (!ring) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const fine = window.matchMedia("(hover: hover) and (pointer: fine)");
    let frame = 0;
    let x = 0, y = 0;
    const paint = () => {
      frame = 0;
      ring.style.setProperty("--form-tilt-x", `${(-y * 5).toFixed(2)}deg`);
      ring.style.setProperty("--form-tilt-y", `${(x * 5).toFixed(2)}deg`);
      ring.style.setProperty("--form-shift-x", `${(x * 5).toFixed(2)}px`);
      ring.style.setProperty("--form-shift-y", `${(y * 5).toFixed(2)}px`);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(paint); };
    const reset = () => { x = y = 0; schedule(); };
    const move = (event: PointerEvent) => {
      if (reduced.matches || !fine.matches || event.pointerType !== "mouse") return;
      const r = ring.getBoundingClientRect();
      if (!r.width || !r.height) return;
      x = Math.max(-1, Math.min(1, (event.clientX - r.left) / r.width * 2 - 1));
      y = Math.max(-1, Math.min(1, (event.clientY - r.top) / r.height * 2 - 1));
      schedule();
    };
    const deviceTilt = (event: Event) => {
      if (reduced.matches || fine.matches) return;
      const detail = (event as CustomEvent<{x:number;y:number}>).detail;
      x = detail.x; y = detail.y; schedule();
    };
    window.addEventListener(TILT_EVENT, deviceTilt);
    ring.addEventListener("pointermove", move, {passive: true});
    ring.addEventListener("pointerleave", reset);
    window.addEventListener("blur", reset);
    reduced.addEventListener("change", reset);
    fine.addEventListener("change", reset);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener(TILT_EVENT, deviceTilt);
      ring.removeEventListener("pointermove", move);
      ring.removeEventListener("pointerleave", reset);
      window.removeEventListener("blur", reset);
      reduced.removeEventListener("change", reset);
      fine.removeEventListener("change", reset);
    };
  }, []);
  const { colorMode, toggleColorMode } = useColorMode();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();
  const { t } = useTranslation();
  const location = useLocation();
  const { register, formState: { errors }, handleSubmit } = useForm({ resolver: zodResolver(schema) });

  useEffect(() => {
    removeAuthToken();
    resetDashboardState();
    if (location.pathname !== "/login") navigate("/login", { replace: true });
  }, []);

  const login = (values: FieldValues) => {
    setError("");
    const formData = new FormData();
    formData.append("username", values.username);
    formData.append("password", values.password);
    formData.append("grant_type", "password");
    setLoading(true);
    fetch("/admin/token", { method: "post", headers: {"X-Panel-Client":"dashboard"}, body: formData })
      .then(({ access_token: token }) => {
        if (typeof token !== "string" || !token) {
          throw new Error("Login response did not contain an access token");
        }
        setAuthToken(token);
        resetDashboardState();
        navigate("/");
      })
      .catch((err) => setError(loginErrorMessage(err)))
      .finally(setLoading.bind(null, false));
  };

  return (
    <Flex className="nebula-login" align="center" justify="center">
      <Galaxy />
      <Box className="nebula-theme">
        {(permission === "required" || permission === "denied") && <IconButton
          className="nebula-motion-permission" variant="outline" size="sm"
          aria-label="فعال کردن حرکت با حسگر گوشی" title="فعال کردن حرکت با حسگر گوشی"
          onClick={enable} icon={<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><rect x="7" y="3" width="10" height="18" rx="2" transform="rotate(-20 12 12)"/><path d="M3 9a9 9 0 0 1 4-6M21 15a9 9 0 0 1-4 6"/></svg>} /> }
        <IconButton variant="outline" size="sm" aria-label={colorMode === "dark" ? "تم روشن" : "تم تیره"} onClick={toggleColorMode} icon={colorMode === "dark" ? <SunIcon width="18" /> : <MoonIcon width="18" />} />
      </Box>
      <Box ref={ringRef} className="nebula-ring">
        <Box className="nebula-orbits" aria-hidden="true">
          <span /><span /><span /><span /><span />
        </Box>
        <Box className="nebula-form">
          <Text as="h1" className="nebula-title">{t("login")}</Text>
          <form onSubmit={handleSubmit(login)}>
            <VStack spacing={4}>
              <FormControl><Input w="full" aria-label={t("username")} placeholder={t("username")} autoComplete="username" {...register("username")} error={t(errors?.username?.message as string)} /></FormControl>
              <FormControl><Input w="full" aria-label={t("password")} type="password" placeholder={t("password")} autoComplete="current-password" {...register("password")} error={t(errors?.password?.message as string)} /></FormControl>
              {error && <Alert status="error" rounded="md"><AlertIcon /><AlertDescription>{error}</AlertDescription></Alert>}
              <Button isLoading={loading} type="submit" w="full" minH="48px" rightIcon={<ArrowRightOnRectangleIcon width="18px" aria-hidden="true" />}>{t("login")}</Button>
            </VStack>
          </form>
        </Box>
      </Box>
    </Flex>
  );
};
export default Login;

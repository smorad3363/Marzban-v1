import {
  Alert,
  AlertDescription,
  AlertIcon,
  Badge,
  Box,
  Button,
  Flex,
  FormControl,
  Grid,
  HStack,
  IconButton,
  useColorMode,
  SimpleGrid,
  Text,
  VStack,
} from "@chakra-ui/react";
import { ArrowRightOnRectangleIcon, ServerStackIcon, ShieldCheckIcon, MoonIcon, SunIcon, AdjustmentsHorizontalIcon } from "@heroicons/react/24/outline";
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

const schema = z.object({
  username: z.string().min(1, "login.fieldRequired"),
  password: z.string().min(1, "login.fieldRequired"),
});

export const Login: FC = () => {
  useBranding();
  const loginSurface = useRef<HTMLDivElement>(null);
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

  useEffect(() => {
    const surface = loginSurface.current;
    if (!surface) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const pointer = window.matchMedia("(hover: hover) and (pointer: fine)");
    let frame = 0;
    let x = 0;
    let y = 0;
    const paint = () => {
      frame = 0;
      surface.style.setProperty("--login-pointer-x", `${x.toFixed(2)}px`);
      surface.style.setProperty("--login-pointer-y", `${y.toFixed(2)}px`);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(paint); };
    const reset = () => { x = 0; y = 0; schedule(); };
    const move = (event: PointerEvent) => {
      if (motion.matches || !pointer.matches || event.pointerType !== "mouse") return;
      const bounds = surface.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;
      x = Math.max(-28, Math.min(28, ((event.clientX - bounds.left) / bounds.width - .5) * 56));
      y = Math.max(-28, Math.min(28, ((event.clientY - bounds.top) / bounds.height - .5) * 56));
      schedule();
    };
    surface.addEventListener("pointermove", move, { passive: true });
    surface.addEventListener("pointerleave", reset);
    window.addEventListener("blur", reset);
    motion.addEventListener("change", reset);
    pointer.addEventListener("change", reset);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      surface.removeEventListener("pointermove", move);
      surface.removeEventListener("pointerleave", reset);
      window.removeEventListener("blur", reset);
      motion.removeEventListener("change", reset);
      pointer.removeEventListener("change", reset);
    };
  }, []);

  const login = (values: FieldValues) => {
    setError("");
    const formData = new FormData();
    formData.append("username", values.username);
    formData.append("password", values.password);
    formData.append("grant_type", "password");
    setLoading(true);
    fetch("/admin/token", { method: "post", body: formData })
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
    <Grid ref={loginSurface} className="console-login" templateColumns={{ base: "1fr", lg: "1fr 1fr" }} gap={{ base: 0, lg: 6 }} p={{ base: 0, lg: 5 }}>
      <Flex direction="column" minH="calc(100dvh - 40px)" minW={0} px={{ base: 6, md: 12 }} pt="max(24px, env(safe-area-inset-top))" pb="max(20px, env(safe-area-inset-bottom))">
        <HStack justify="flex-end" w="full" gap={4}>
          <IconButton variant="outline" size="sm" flexShrink={0} aria-label={colorMode === "dark" ? "تم روشن" : "تم تیره"} onClick={toggleColorMode} icon={colorMode === "dark" ? <SunIcon width="18" /> : <MoonIcon width="18" />} />
        </HStack>
        <Flex flex="1" align="center" justify="center" py={{ base: 10, lg: 14 }}>
          <Box w="full" maxW="400px">
            <Box w="full">
              <form onSubmit={handleSubmit(login)}>
                <VStack spacing={5}>
                  <FormControl><Input w="full" label={t("username")} placeholder={t("username")} autoComplete="username" {...register("username")} error={t(errors?.username?.message as string)} /></FormControl>
                  <FormControl><Input w="full" label={t("password")} type="password" placeholder={t("password")} autoComplete="current-password" {...register("password")} error={t(errors?.password?.message as string)} /></FormControl>
                  {error && <Alert status="error" rounded="md"><AlertIcon /><AlertDescription>{error}</AlertDescription></Alert>}
                  <Button isLoading={loading} type="submit" w="full" colorScheme="primary" mt={1} minH="48px" rightIcon={<ArrowRightOnRectangleIcon width="18px" aria-hidden="true" />}>{t("login")}</Button>
                </VStack>
              </form>
            </Box>
          </Box>
        </Flex>
      </Flex>
      <Flex className="console-login-story" display={{ base: "none", lg: "flex" }} direction="column" justify="space-between" p={{ lg: 8, xl: 12 }} overflow="hidden">
        <HStack color="var(--panel-text-muted)" fontSize="xs" justify="space-between"><Text letterSpacing=".15em" fontSize="xs">MARZBAN / WORKSPACE</Text><ShieldCheckIcon width="20" aria-hidden="true" /></HStack>
        <Box py={12} maxW="520px" mx="auto" w="full">
          <Box className="console-login-diagram" mb={10} aria-hidden="true">
            <HStack justify="space-between" pb={4} borderBottom="1px solid var(--panel-border)"><HStack spacing={2}><Box w="7px" h="7px" bg="var(--panel-accent)" borderRadius="full" /><Text fontSize="xs" fontWeight="600">یک فضای کاری، یک نگاه دقیق</Text></HStack><Box w="30px" h="5px" bg="var(--panel-border-strong)" borderRadius="full" /></HStack>
            <SimpleGrid columns={3} spacing={3} mt={5}>{[UsersSymbol, ServerStackIcon, AdjustmentsHorizontalIcon].map((Icon, i) => <Box key={i} p={4} borderRadius="12px" border="1px solid var(--panel-border)" bg="var(--panel-surface)"><Icon width="22" color="var(--panel-accent)" /><Box mt={4} h="6px" w="65%" bg="var(--panel-border-strong)" borderRadius="full" /><Box mt={2} h="5px" w="40%" bg="var(--panel-border)" borderRadius="full" /></Box>)}</SimpleGrid>
            <Box mt={5} h="100px" borderRadius="12px" bg="var(--panel-accent-soft)" p={4}><svg viewBox="0 0 400 70" width="100%" height="100%" preserveAspectRatio="none" fill="none"><path d="M0 60 C35 62 32 32 70 42 S110 66 145 30 S185 40 220 16 S280 45 310 20 S365 23 400 5" stroke="var(--panel-accent)" strokeWidth="2" vectorEffect="non-scaling-stroke" /></svg></Box>
          </Box>
          <Text as="h2" fontSize={{ lg: "32px", xl: "40px" }} fontWeight="600" lineHeight="1.7" letterSpacing="-.03em">مدیریت منظم.<br /><Text as="span" color="var(--panel-accent)">تصمیم‌های روشن.</Text></Text>
          <Text mt={4} fontSize="sm" color="var(--panel-text-muted)" lineHeight="2" maxW="44ch">کاربران، دسترسی‌ها و حسابداری، در یک محیط یکپارچه و همیشه در دسترس.</Text>
        </Box>
        <HStack color="var(--panel-text-muted)" fontSize="xs" spacing={6}><HStack spacing={2}><ShieldCheckIcon width="16" aria-hidden="true" /><Text>دسترسی کنترل‌شده</Text></HStack><HStack spacing={2}><ServerStackIcon width="16" aria-hidden="true" /><Text>مدیریت یکپارچه</Text></HStack></HStack>
      </Flex>
    </Grid>
  );
};
const UsersSymbol = ShieldCheckIcon;
export default Login;

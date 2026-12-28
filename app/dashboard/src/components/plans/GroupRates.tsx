import {
  Alert,
  Box,
  Button,
  Flex,
  FormControl,
  FormLabel,
  Input,
  Select,
  SimpleGrid,
  Stack,
  Text,
  useToast,
} from "@chakra-ui/react";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "react-query";
import { Surface } from "design-system/Console";
import { fetch } from "service/http";
import { localizedApiError } from "utils/apiError";

type Price = number | null;
type Rates = { usage: Price; allocated: Price };
type Response = Rates & {
  version: number;
  overrides: Record<string, Partial<Rates>>;
  admins: { id: number; username: string; mode: string }[];
  plans: Record<string, Record<string, number>>;
};
type Plan = { id: number; name: string; price: number };
export function GroupRates({ id, plans }: { id: number; plans: Plan[] }) {
  const url = "/access-groups/" + id + "/billing-rates";
  const q = useQuery<Response>(url, () => fetch(url), {
    refetchOnWindowFocus: false,
  });
  if (q.isError)
    return (
      <Alert status="error">
        دریافت قیمت‌ها ناموفق بود
        <Button onClick={() => q.refetch()}>تلاش دوباره</Button>
      </Alert>
    );
  if (!q.data) return <Text>در حال دریافت قیمت‌ها…</Text>;
  return <Editor key={q.data.version} data={q.data} url={url} plans={plans} />;
}
function Editor({
  data,
  url,
  plans,
}: {
  data: Response;
  url: string;
  plans: Plan[];
}) {
  const [target, setTarget] = useState("");
  const qc = useQueryClient(),
    toast = useToast();
  const [values, setValues] = useState<Record<string, string>>({});
  const admin = data.admins.find((a) => String(a.id) === target);
  const fields = admin
    ? admin.mode === "USED_TRAFFIC"
      ? ["usage"]
      : ["allocated"]
    : ["usage", "allocated"];
  const save = useMutation(
    (body: object) => fetch(url, { method: "PUT", body }),
    {
      onSuccess: async () => {
        await Promise.all(
          [
            url,
            "available-user-plans",
            "admin-management",
            "user-plans",
            "tariff-catalog",
          ].map((k) => qc.invalidateQueries(k))
        );
        toast({ title: "قیمت‌ها ذخیره شدند", status: "success" });
      },
      onError: (e: unknown) =>
        void toast({ title: localizedApiError(e), status: "error" }),
    }
  );
  const entries = fields.map((k) => ({
    key: k,
    name: k === "usage" ? "مصرف واقعی هر گیگ" : "هر گیگ فرم آزاد",
    base: data[k as keyof Rates],
    price: target
      ? data.overrides[target]?.[k as keyof Rates]
      : data[k as keyof Rates],
  }));
  if (admin?.mode === "ALLOCATED_TRAFFIC")
    for (const p of plans)
      entries.push({
        key: String(p.id),
        name: p.name,
        base: p.price,
        price: data.plans[target]?.[p.id],
      });
  const value = (e: (typeof entries)[number]) =>
    values[e.key] ?? String(e.price ?? "");
  const parse = (v: string) => (v.trim() === "" ? null : Number(v));
  const invalid = entries.some(
    (e) =>
      value(e) !== "" && (!/^\d+$/.test(value(e)) || Number(value(e)) > 1e12)
  );
  return (
    <Surface p={4}>
      <Stack spacing={4}>
        <Flex gap={3} wrap="wrap" align="center">
          <Box flex="1 1 200px">
            <Text fontWeight="600">قیمت‌گذاری گروه</Text>
            <Text color="var(--panel-text-muted)" fontSize="sm">
              همه مبالغ به تومان هستند. صفر یعنی رایگان.
            </Text>
          </Box>
          <Select
            aria-label="قیمت برای"
            maxW="300px"
            value={target}
            isDisabled={save.isLoading}
            onChange={(e) => {
              setTarget(e.target.value);
              setValues({});
            }}
          >
            <option value="">پیش‌فرض گروه</option>
            {data.admins.map((a) => (
              <option key={a.id} value={a.id}>
                {a.username} · {a.mode === "USED_TRAFFIC" ? "مصرفی" : "تخصیصی"}
              </option>
            ))}
          </Select>
        </Flex>
        <Text fontSize="sm">
          {target
            ? "خالی گذاشتن هر مبلغ، قیمت پیش‌فرض گروه را اعمال می‌کند."
            : "برای قیمت اختصاصی، ادمین را از فهرست انتخاب کنید. نرخ خالی یعنی این روش در دسترس نیست."}
        </Text>
        <SimpleGrid columns={{ base: 1, md: 2 }} spacing={3}>
          {entries.map((e) => (
            <FormControl key={e.key}>
              <FormLabel>{e.name}</FormLabel>
              <Input
                dir="ltr"
                inputMode="numeric"
                placeholder={
                  target && e.base != null
                    ? e.base.toLocaleString("fa-IR")
                    : "تعریف نشده"
                }
                value={value(e)}
                onChange={(ev) =>
                  setValues({
                    ...values,
                    [e.key]: ev.target.value
                      .replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 1776))
                      .replace(/[,٬]/g, ""),
                  })
                }
              />
              {target && (
                <Text fontSize="xs" color="var(--panel-text-muted)" mt={1}>
                  پیش‌فرض گروه ·{" "}
                  {e.base?.toLocaleString("fa-IR") ?? "تعریف نشده"}
                </Text>
              )}
            </FormControl>
          ))}
        </SimpleGrid>
        <Flex justify="end" wrap="wrap" gap={2}>
          {target && (
            <Button
              variant="ghost"
              onClick={() =>
                setValues(Object.fromEntries(entries.map((e) => [e.key, ""])))
              }
            >
              بازگشت به پیش‌فرض
            </Button>
          )}
          <Button
            colorScheme="primary"
            isDisabled={invalid || !Object.keys(values).length}
            isLoading={save.isLoading}
            onClick={() =>
              save.mutate({
                expected_version: data.version,
                admin_id: target ? Number(target) : null,
                ...Object.fromEntries(
                  entries
                    .filter((e) => fields.includes(e.key))
                    .map((e) => [e.key, parse(value(e))])
                ),
                plans: Object.fromEntries(
                  entries
                    .filter((e) => !fields.includes(e.key) && e.key in values)
                    .map((e) => [e.key, parse(value(e))])
                ),
              })
            }
          >
            ذخیره قیمت‌ها
          </Button>
        </Flex>
      </Stack>
    </Surface>
  );
}

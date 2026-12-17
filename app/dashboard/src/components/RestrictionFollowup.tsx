import { Box, Button, HStack, Stack, Text, Textarea, useToast } from "@chakra-ui/react";
import { useState } from "react";
import { useMutation, useQueryClient } from "react-query";
import { fetch } from "service/http";
import { apiErrorInfo, localizedApiError } from "utils/apiError";
import { alertTime, fa, Incident } from "./alerts/presentation";

function MessageForm({ requestId, replyTo, onClose }: { requestId?: string | null; replyTo?: number; onClose: () => void }) {
  const toast = useToast();
  const client = useQueryClient();
  const [message,setMessage] = useState("");
  const reply = replyTo !== undefined;
  const send = useMutation(() => fetch<{sent: boolean; already_sent: boolean}>(
    reply ? `/admin-management/alert-center/${replyTo}/reply` : `/account/restriction-followup${requestId ? "?" + new URLSearchParams({request_id:requestId}) : ""}`,
    {method:"POST", body:{message:message.trim()}}), {
    onSuccess: data => {
      client.invalidateQueries("alert-center");
      toast({title: data.already_sent ? "این پیام قبلاً ثبت شده است" : reply ? "پاسخ ثبت شد" : "درخواست پیگیری ثبت شد",status:"success"});
      onClose();
    },
    onError: error => { toast({title:"پیام ارسال نشد",description:localizedApiError(error),status:"error"}); },
  });
  return <Stack dir="rtl" lang="fa" spacing={2} w="full" minW={0} align="stretch" textAlign="start">
    <Text as="label" fontSize="sm" fontWeight="500">{reply ? "متن پاسخ" : "توضیحات (اختیاری)"}
      <Textarea mt={2} dir="rtl" fontSize="15px" lineHeight="1.8" minH="96px" maxLength={500}
        value={message} onChange={event=>setMessage(event.target.value)} placeholder={reply ? "پاسخ خود را بنویسید" : "علت درخواست پیگیری را بنویسید"} />
    </Text>
    <Text fontSize="13px" color="var(--panel-text-muted)" sx={{fontVariantNumeric:"tabular-nums"}}>{fa(message.length)} از ۵۰۰ کاراکتر</Text>
    <HStack spacing={2} flexWrap="wrap">
      <Button type="button" minH="44px" colorScheme="primary" isLoading={send.isLoading} isDisabled={reply && !message.trim()} onClick={()=>send.mutate()}>{reply ? "ارسال پاسخ" : "ارسال درخواست"}</Button>
      <Button type="button" minH="44px" variant="ghost" isDisabled={send.isLoading} onClick={onClose}>انصراف</Button>
    </HStack>
  </Stack>;
}

export function RestrictionFollowup({ requestId }: { requestId?: string | null }) {
  const [open,setOpen] = useState(false);
  return open ? <MessageForm requestId={requestId} onClose={()=>setOpen(false)} /> :
    <Button type="button" minH="44px" size="sm" variant="outline" onClick={()=>setOpen(true)}>پیگیری از ادمین</Button>;
}

export function FollowupThread({ item }: {item: Incident}) {
  const [reply,setReply] = useState(false);
  const messages = item.details.followup_messages;
  if (!Array.isArray(messages) || !messages.length) return null;
  return <Stack spacing={3} borderTopWidth="1px" borderColor="var(--panel-border)" mt={3} pt={3} minW={0}>
    <HStack justify="space-between" align="start" flexWrap="wrap">
      <Text fontSize="15px" fontWeight="600">پیگیری تعلیق</Text>
      <Text fontSize="13px" color="var(--panel-text-muted)">{fa(messages.length)} پیام{!item.seen ? " · خوانده‌نشده" : ""}</Text>
    </HStack>
    <Stack spacing={3} maxH="320px" overflowY="auto" overscrollBehavior="contain" role="log" aria-label="تاریخچه پیگیری" tabIndex={0}>
      {messages.map((m: {id:string; sender:string; username?:string; text:string; at:string; request_id?:string})=>
        <Box key={m.id} borderInlineStartWidth="2px" borderColor={m.sender==="manager" ? "var(--panel-accent)" : "var(--panel-border)"} ps={3} minW={0}>
          <HStack justify="space-between" gap={2} align="start" flexWrap="wrap"><Text fontSize="13px" fontWeight="500">{m.sender==="manager" ? <>ادمین {m.username && <bdi>{m.username}</bdi>}</> : <bdi>{item.admin_username}</bdi>}</Text><Text fontSize="13px" color="var(--panel-text-muted)">{alertTime(m.at)}</Text></HStack>
          <Text fontSize="15px" lineHeight="1.8" whiteSpace="pre-wrap" overflowWrap="anywhere" textAlign="start"><bdi>{m.text}</bdi></Text>
          {m.request_id && <Text fontSize="13px" color="var(--panel-text-muted)" overflowWrap="anywhere">کد پیگیری: <bdi dir="ltr">{m.request_id}</bdi></Text>}
        </Box>)}
    </Stack>
    {!item.resolved_at && (item.details.followup_can_reply ?
      reply ? <MessageForm replyTo={item.id} onClose={()=>setReply(false)}/> : <Button alignSelf="start" type="button" minH="44px" variant="outline" size="sm" onClick={()=>setReply(true)}>پاسخ به ادمین</Button>
      : item.details.followup_can_send ? <Box><RestrictionFollowup /></Box> : null)}
  </Stack>;
}

export function CreationErrorDetails({error}: {error: unknown}) {
  const info=apiErrorInfo(error);
  const restricted=["account_read_only","admin_account_read_only","financial_account_frozen","ancestor_suspended"].includes(info.code);
  return <Stack spacing={2}><Text whiteSpace="pre-line">{localizedApiError(error)}</Text>{restricted && <RestrictionFollowup requestId={info.requestId}/>}</Stack>;
}

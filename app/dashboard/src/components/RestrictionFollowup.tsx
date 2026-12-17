import { Button, Stack, Text, useToast } from "@chakra-ui/react";
import { useMutation, useQueryClient } from "react-query";
import { fetch } from "service/http";
import { apiErrorInfo, localizedApiError } from "utils/apiError";

export function RestrictionFollowup({ requestId }: { requestId?: string | null }) {
  const toast = useToast();
  const client = useQueryClient();
  const send = useMutation(() => fetch<{sent: boolean; already_sent: boolean}>(`/account/restriction-followup${requestId ? "?" + new URLSearchParams({request_id:requestId}) : ""}`, {method:"POST"}), {
    onSuccess: data => {
      client.invalidateQueries("alert-center");
      toast({title: data.already_sent ? "درخواست قبلی ثبت شده است." : "درخواست پیگیری برای ادمین ثبت شد.",status:"success"});
    },
    onError: error => { toast({title:"درخواست ارسال نشد",description:localizedApiError(error),status:"error"}); },
  });
  return <Button type="button" size="sm" variant="outline" isLoading={send.isLoading} isDisabled={send.isSuccess} onClick={()=>send.mutate()}>{send.isSuccess ? "درخواست ثبت شد" : "پیگیری از ادمین"}</Button>;
}

export function CreationErrorDetails({error}: {error: unknown}) {
  const info=apiErrorInfo(error);
  const restricted=["account_read_only","admin_account_read_only","financial_account_frozen","ancestor_suspended"].includes(info.code);
  return <Stack spacing={2}><Text whiteSpace="pre-line">{localizedApiError(error)}</Text>{restricted && <RestrictionFollowup requestId={info.requestId}/>}</Stack>;
}

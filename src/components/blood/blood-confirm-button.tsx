"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { logClientAction } from "@/app/(main)/log-action";
import { SETTLEMENT_TYPE_LABEL, type BloodType, type SettlementType } from "@/lib/types/blood";
import { settlementChoices } from "@/lib/blood/hospital";
import { confirmBloodRecord } from "@/lib/actions/order-mutations";

interface BloodConfirmButtonProps {
  recordId: string;
  hospitalName: string;
  recordType: BloodType;
  /** 거점병원에서 받은 강아지 혈액 — "거점 (정산 없음)"이 미리 골라져 있다 */
  hubCase?: boolean;
}

export function BloodConfirmButton({ recordId, hospitalName, recordType, hubCase = false }: BloodConfirmButtonProps) {
  const [open, setOpen] = useState(false);
  const [settlementType, setSettlementType] = useState<SettlementType | "">(hubCase ? "hub" : "");
  const choices = settlementChoices({ type: recordType }, hubCase);
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState("");
  const router = useRouter();

  const handleConfirm = async () => {
    if (!settlementType) {
      setError("결제 방식을 선택해주세요.");
      return;
    }

    setError("");
    setIsProcessing(true);

    try {
      await confirmBloodRecord(recordId, settlementType);
      logClientAction("blood", "confirm_blood", `${hospitalName} 혈액 기록 확인 (${SETTLEMENT_TYPE_LABEL[settlementType as SettlementType]})`);
      setOpen(false);
      router.push("/blood");
    } catch {
      setError("처리에 실패했습니다.");
      setIsProcessing(false);
    }
  };

  return (
    <>
      <Button className="w-full" onClick={() => setOpen(true)}>
        <Check className="h-4 w-4" />
        확인 처리
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>확인 처리</DialogTitle>
            <DialogDescription>
              {hubCase
                ? "강아지 혈액 거점병원에서 받은 혈액이라 거래명세서·금액은 챙기지 않아도 돼요."
                : "결제 방식을 선택해주세요."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-2">
              <Label>결제 방식</Label>
              <Select value={settlementType} onValueChange={(v) => setSettlementType(v as SettlementType)}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="결제 방식 선택" />
                </SelectTrigger>
                <SelectContent>
                  {choices.map((value) => (
                    <SelectItem key={value} value={value}>{SETTLEMENT_TYPE_LABEL[value]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
          </div>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                취소
              </Button>
            </DialogClose>
            <Button onClick={handleConfirm} disabled={isProcessing}>
              {isProcessing ? "처리 중..." : "확인 완료"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

"use client";

import { useState } from "react";
import { BackButton } from "@/components/back-button";
import { ListSkeleton, EmptyState, StaleNotice } from "@/components/workspace/feedback";
import { PageHeader } from "@/components/page-header";
import { UnderlineTabs } from "@/components/list-parts";
import { ComparisonTable } from "./comparison-table";
import { AliasManagement } from "./alias-management";
import { ItemCleanup } from "./item-cleanup";
import { fetchPriceCompareData } from "@/lib/actions/price-compare-action";
import type { KindMap } from "@/components/price-compare/kind-filter";
import { fetchLatestInvoicePrices } from "@/lib/actions/product-link-actions";
import { useAuth } from "@/hooks/use-auth";
import { useCachedLoad } from "@/hooks/use-cached-load";
import { screenKey } from "@/lib/utils/screen-cache";
import type {
  Vendor,
  VendorProduct,
  UnifiedProduct,
  ItemNameAlias,
} from "@/lib/types/price-compare";

interface PriceCompareData {
  vendors: (Vendor & { product_count: number })[];
  vendorProducts: VendorProduct[];
  unifiedProducts: UnifiedProduct[];
  itemAliases: ItemNameAlias[];
  /** 품목마다 약품 설명의 분류·제형 (예전에 기억해 둔 자료에는 없을 수 있다) */
  productKinds?: KindMap;
}

type Tab = "compare" | "cleanup" | "aliases";

/** 가격표 + 약/소모품 구분 (가격 비교 화면만 구분을 함께 읽는다) */
const loadPriceCompare = () => fetchPriceCompareData({ kinds: true });

const NO_INVOICE_PRICES: Record<string, { price: number; date: string }> = {};

export function PriceComparePage() {
  const { userId } = useAuth();
  const [tab, setTab] = useState<Tab>("compare");
  // 조금 전에 본 가격표가 있으면 먼저 보여 주고 뒤에서 새로 읽어 바꾼다. loadData = 추가·수정 뒤에 다시 읽기(항상 새로).
  // 서버 호출은 보낸 순서대로 하나씩 처리된다 → 표 데이터를 먼저 보내고(위에 쓴 것이 먼저 나간다),
  // 명세서 단가(참고 표시)는 그 뒤에 보낸다. 반대로 두면 표가 명세서 단가를 기다리느라 1초쯤 늦게 뜬다.
  const { data, error, stale, reload: loadData } = useCachedLoad<PriceCompareData>(screenKey("price-compare", userId), loadPriceCompare);
  /** 업체×품목별 최근 명세서 단가 — 표가 뜬 뒤에 따로 읽는다(없어도 표는 동작한다) */
  const invoicePrices = useCachedLoad(screenKey("latest-invoice-prices", userId), fetchLatestInvoicePrices).data ?? NO_INVOICE_PRICES;

  return (
    <div className="mx-auto max-w-md md:max-w-2xl lg:max-w-full">
      <PageHeader
        title="가격 비교"
        leading={
          <div className="lg:hidden">
            <BackButton fallbackHref="/more" />
          </div>
        }
        tabs={
          <UnderlineTabs<Tab>
            ariaLabel="가격 비교 보기"
            value={tab}
            onValueChange={setTab}
            items={[
              { value: "compare", label: "가격 비교표" },
              // 정리함: 표준 품목과 연결 안 된 주문 이름 + 비교표에 안 보이는 업체 품목
              { value: "cleanup", label: "정리함", count: data ? data.vendorProducts.filter((p) => !p.unified_product_id).length : undefined },
              { value: "aliases", label: "품목 매칭", count: data?.itemAliases.length },
            ]}
          />
        }
      />

      {error ? (
        <div className="p-4 lg:px-6">
          <div className="rounded-xl bg-card ring-1 ring-border">
            <EmptyState title="가격 비교를 불러오지 못했어요" description={error} />
          </div>
        </div>
      ) : !data ? (
        <div className="p-4 lg:px-6">
          <ListSkeleton rows={10} />
        </div>
      ) : (
        <div className="space-y-4 p-4 lg:px-6">
          {stale && <StaleNotice />}

          {tab === "compare" ? (
            <ComparisonTable
              vendors={data.vendors.filter((v) => v.show_in_compare !== false)}
              vendorProducts={data.vendorProducts}
              unifiedProducts={data.unifiedProducts}
              onDataChange={loadData}
              invoicePrices={invoicePrices}
              kinds={data.productKinds}
            />
          ) : tab === "cleanup" ? (
            <ItemCleanup
              vendors={data.vendors}
              vendorProducts={data.vendorProducts}
              unifiedProducts={data.unifiedProducts}
              onChange={loadData}
              kinds={data.productKinds}
            />
          ) : (
            <AliasManagement
              aliases={data.itemAliases}
              unifiedProducts={data.unifiedProducts}
              onChange={loadData}
            />
          )}
        </div>
      )}
    </div>
  );
}

import type Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchInvoiceLines } from "@/lib/invoices/lines";
import { fetchItemOverview, searchItems } from "@/lib/actions/item-overview-action";
import { fetchPriceAnalysis } from "@/lib/actions/price-analysis-action";
import { buildVendorIndex } from "@/lib/utils/vendor-name";
import { daysWaiting, DELAY_FIRST_DAYS } from "@/lib/orders/arrival-delay";
import { ORDER_STATUS_LABEL, type OrderStatus } from "@/lib/types/order";
import { CATEGORIES, FORMS, lowestPrice, searchCatalog } from "@/lib/products/info";
import { loadCatalog } from "@/lib/products/info-store";
import { serverMemo } from "@/lib/utils/server-memo";

/**
 * "물어보기"(관리자용 질문 답변)의 도구.
 *
 * AI 가 DB 를 직접 조회하지 않는다. 여기 있는 **읽기 전용** 함수만 부를 수 있고, 그 결과로만 답한다.
 * 쓰기(발주·검수·수정·삭제)를 하는 도구는 없다 — 새 도구를 더할 때도 읽기만 하게 둘 것.
 * 각 도구는 답의 근거가 되는 화면 링크(source)를 함께 돌려준다.
 *
 * "use server" 파일이 아니다. assistant-action.ts 가 requireAdmin() 으로 관리자임을 확인한 뒤에만 부른다.
 */

export interface ToolSource {
  label: string;
  href: string;
}
export interface ToolOutput {
  result: unknown;
  source?: ToolSource;
}

const DATE = { type: "string", description: "YYYY-MM-DD" } as const;

export const ASSISTANT_TOOLS: Anthropic.Tool[] = [
  {
    name: "spend_summary",
    description:
      "확정한 거래명세서 기준 지출 합계. 기간(필수)과 업체(선택)로 총액, 명세서 장수, 업체별 합계, 월별 합계를 돌려준다. '이번 달 얼마 썼어', 'vs팜에 얼마 냈어', '어느 업체에 가장 많이 썼어' 같은 질문에 쓴다. 금액은 할인후 기준 원.",
    input_schema: {
      type: "object",
      properties: { start: DATE, end: DATE, vendor: { type: "string", description: "업체 이름 (선택). 비우면 전체 업체" } },
      required: ["start", "end"],
    },
  },
  {
    name: "item_overview",
    description:
      "약품·품목 하나의 정보: 지금 업체별 가격, 명세서 단가 추이, 주문 횟수·간격, 최근 주문과 그때 단가, 더 싼 업체가 있는지. '메로페넴 얼마야', '마지막으로 언제 얼마에 샀어', '얼마나 자주 주문해' 같은 질문에 쓴다. 이름은 일부만 넣어도 된다.",
    input_schema: { type: "object", properties: { name: { type: "string", description: "품목 이름" } }, required: ["name"] },
  },
  {
    name: "find_products",
    description:
      "우리 병원이 취급하는 품목을 종류로 찾기. 제형(안연고·점안액·주사제 …), 분류(항생제·소염·진통제 …), 또는 낱말(성분 이름 등)로 찾아 품목 목록과 지금 가장 싼 가격을 돌려준다. '안연고 목록과 가격', '항생제 주사 뭐 있어', '오플록사신 들어간 약' 같은 질문에 쓴다. 조건끼리는 '그리고', 한 조건 안의 값끼리는 '또는'이다. 예: 눈에 쓰는 약 전부 → forms: [점안액, 안연고]. 품목 하나의 자세한 가격·주문 이력은 item_overview.",
    input_schema: {
      type: "object",
      properties: {
        forms: { type: "array", items: { type: "string", enum: [...FORMS] }, description: "제형 (선택)" },
        categories: { type: "array", items: { type: "string", enum: [...CATEGORIES] }, description: "분류 — 무엇에 쓰는가 (선택)" },
        keywords: { type: "array", items: { type: "string" }, description: "낱말 (선택). 품목 이름·성분·설명에서 찾는다. 하나라도 들어 있으면 맞는 것으로 본다. 성분은 한글·영문을 같이 넣으면 좋다" },
      },
    },
  },
  {
    name: "price_changes",
    description:
      "두 기간(A → B) 사이 단가가 오르거나 내린 품목. 체감 인상률, 금액 영향이 큰 오른 품목·내린 품목, 단가가 급변해 확인이 필요한 품목을 돌려준다. '지난달보다 오른 약품', '올해 단가 많이 오른 거' 같은 질문에 쓴다.",
    input_schema: {
      type: "object",
      properties: { a_start: DATE, a_end: DATE, b_start: DATE, b_end: DATE },
      required: ["a_start", "a_end", "b_start", "b_end"],
    },
  },
  {
    name: "delayed_orders",
    description: `발주한 지 ${DELAY_FIRST_DAYS}일이 넘도록 아직 들어오지 않은(검수대기) 주문 목록. '안 들어온 주문', '입고 지연' 질문에 쓴다.`,
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "search_orders",
    description:
      "주문 찾기. 품목 이름·상태·업체·기간으로 최근 주문을 최대 30건 돌려주고, 조건에 맞는 전체 건수도 준다. '물티슈 주문 내역', '지금 발주 대기 몇 건', '쿠팡에 주문한 거' 같은 질문에 쓴다. 가격은 들어 있지 않다(가격은 item_overview).",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "품목 이름 일부 (선택)" },
        status: { type: "string", enum: ["pending", "ordered", "inspecting", "out_of_stock"], description: "pending=주문신청(발주 전), ordered=검수대기(발주함), inspecting=검수완료, out_of_stock=품절 (선택)" },
        vendor: { type: "string", description: "업체 이름 일부 (선택)" },
        since: { ...DATE, description: "이 날짜 이후 주문만 (선택, YYYY-MM-DD)" },
      },
    },
  },
];

const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const text = (v: unknown, max = 80): string => (typeof v === "string" ? v.trim().slice(0, max) : "");
const round = (n: number) => Math.round(n);
/** ilike 검색어의 특수문자를 글자 그대로 찾게 */
const like = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export async function runAssistantTool(name: string, input: unknown, supabase: SupabaseClient): Promise<ToolOutput> {
  const i = (input ?? {}) as Record<string, unknown>;

  if (name === "spend_summary") {
    if (!isDate(i.start) || !isDate(i.end)) return { result: { error: "start, end 는 YYYY-MM-DD 여야 해요." } };
    const vendorText = text(i.vendor);
    let vendorId: string | null = null;
    let vendorLabel = "전체 업체";
    if (vendorText) {
      const [{ data: vendors }, { data: aliases }] = await Promise.all([
        supabase.from("vendors").select("id, name"),
        supabase.from("vendor_aliases").select("vendor_id, alias"),
      ]);
      const list = (vendors ?? []) as { id: string; name: string }[];
      const index = buildVendorIndex(list, ((aliases ?? []) as { vendor_id: string; alias: string }[]).map((a) => ({ vendorId: a.vendor_id, alias: a.alias })));
      const found = index.resolve(vendorText) ?? list.find((v) => v.name.toLowerCase().includes(vendorText.toLowerCase())) ?? null;
      if (!found) return { result: { error: `'${vendorText}'에 해당하는 업체를 찾지 못했어요.`, vendors: list.map((v) => v.name).slice(0, 80) } };
      vendorId = found.id;
      vendorLabel = found.name;
    }
    const lines = await fetchInvoiceLines(supabase, { vendorId, start: i.start, end: i.end });
    const byVendor = new Map<string, { amount: number; lines: number }>();
    const byMonth = new Map<string, number>();
    const invoices = new Set<string>();
    let total = 0;
    for (const l of lines) {
      total += l.amount;
      invoices.add(l.invoiceId);
      const v = byVendor.get(l.vendorName) ?? { amount: 0, lines: 0 };
      v.amount += l.amount;
      v.lines += 1;
      byVendor.set(l.vendorName, v);
      const m = l.invoiceDate ? l.invoiceDate.slice(0, 7) : "날짜 없음";
      byMonth.set(m, (byMonth.get(m) ?? 0) + l.amount);
    }
    return {
      result: {
        vendor: vendorLabel,
        period: `${i.start} ~ ${i.end}`,
        total_won: round(total),
        invoices: invoices.size,
        lines: lines.length,
        by_vendor: [...byVendor.entries()].map(([vendor, v]) => ({ vendor, won: round(v.amount), lines: v.lines })).sort((a, b) => b.won - a.won).slice(0, 15),
        by_month: [...byMonth.entries()].map(([month, won]) => ({ month, won: round(won) })).sort((a, b) => a.month.localeCompare(b.month)),
        note: "확정한 거래명세서의 금액 합계(할인후). 명세서로 처리하지 않은 구매(예: 온라인몰)는 들어 있지 않다.",
      },
      source: { label: `거래처원장 · ${vendorLabel}`, href: "/vendor-ledger" },
    };
  }

  if (name === "item_overview") {
    const q = text(i.name);
    if (!q) return { result: { error: "품목 이름이 필요해요." } };
    // 이름이 정확하지 않을 수 있으므로 표준 품목에서 먼저 찾는다
    const candidates = await searchItems(q);
    const target = candidates[0];
    const o = await fetchItemOverview(target ? { productId: target.id } : { name: q });
    const s = o.stats;
    return {
      result: {
        item: o.title,
        linked_to_standard_product: !!o.product,
        other_matches: candidates.slice(1, 6).map((c) => c.name),
        current_prices_won: o.currentPrices.map((p) => ({ vendor: p.vendor, won: p.price })),
        cheaper_vendor: o.cheaper,
        last_invoice_price_won: s?.lastPrice ?? null,
        price_change_pct_first_to_last: s?.changePct == null ? null : Math.round(s.changePct * 10) / 10,
        invoice_price_history: {
          invoice_count: o.trend.length,
          first_invoice_date: o.trend[0]?.date ?? null,
          last_invoice_date: o.trend[o.trend.length - 1]?.date ?? null,
          min_won: s?.minPrice ?? null,
          max_won: s?.maxPrice ?? null,
          note: "단가 기록(명세서)은 first_invoice_date 부터만 있다. 그 전의 단가는 알 수 없다. 주문 날짜(first_order_date)와는 다른 것이다.",
        },
        outlier_prices_excluded: s?.outlierCount ?? 0,
        order_count: s?.orderCount ?? 0,
        total_quantity: s?.totalQuantity ?? 0,
        average_days_between_orders: s?.avgIntervalDays ?? null,
        first_order_date: s?.firstOrderAt?.slice(0, 10) ?? null,
        last_order_date: s?.lastOrderAt?.slice(0, 10) ?? null,
        recent_invoice_prices: o.trend.slice(-8).map((t) => ({ date: t.date, vendor: t.vendor, won: t.unitPrice, qty: t.quantity, needs_review: t.outlier })),
        recent_orders: o.orders.slice(0, 8).map((r) => ({
          date: r.createdAt.slice(0, 10),
          name: r.itemName,
          qty: r.quantity,
          unit: r.unit,
          vendor: r.vendor,
          status: ORDER_STATUS_LABEL[r.status as OrderStatus] ?? r.status,
          price_won: r.price,
          price_basis: r.priceBasis === "invoice" ? "그 주문을 검수한 명세서 단가" : r.priceBasis === "estimate" ? "가까운 날짜 명세서로 추정" : null,
        })),
        names_written_on_orders: o.names.slice(0, 8),
        description: o.info
          ? { ingredient: o.info.ingredient, category: o.info.category, form: o.info.form, summary: o.info.summary, verified_by_staff: o.info.status === "confirmed" }
          : null,
        same_ingredient_products: o.sameIngredient.slice(0, 15).map((x) => ({
          name: x.name,
          form: x.form,
          lowest_price_won: x.low?.won ?? null,
          lowest_price_vendor: x.low?.vendor ?? "",
          description_verified_by_staff: x.verified,
        })),
        same_ingredient_note: o.sameIngredient.length > 0 ? "성분이 같은 다른 품목이다. 용량·포장이 다를 수 있어 가격만으로 어느 쪽이 싸다고 말하지 않는다." : undefined,
        other_ingredient_alternatives: o.alternatives.map((x) => ({ name: x.name, ingredient: x.ingredient, lowest_price_won: x.low?.won ?? null, lowest_price_vendor: x.low?.vendor ?? "" })),
        alternatives_note: o.alternatives.length > 0 ? "같은 분류·제형이지만 성분이 다른 품목이다. 대신 쓸 수 있는지는 수의사가 판단한다 — 바꿔 써도 된다고 말하지 않는다." : undefined,
      },
      source: { label: `약품 한눈에 보기 · ${o.title}`, href: o.product ? `/items?product=${o.product.id}` : `/items?name=${encodeURIComponent(q)}` },
    };
  }

  if (name === "find_products") {
    const list = (v: unknown) => (Array.isArray(v) ? v.map((x) => text(x, 40)).filter(Boolean).slice(0, 12) : []);
    const query = { forms: list(i.forms), categories: list(i.categories), keywords: list(i.keywords) };
    if (query.forms.length + query.categories.length + query.keywords.length === 0) return { result: { error: "forms, categories, keywords 중 하나는 있어야 해요." } };
    // 누가 불러도 같은 목록이라 1분 동안 다시 읽지 않는다 (관리자 확인은 assistant-action 이 이미 했다)
    const catalog = await serverMemo("product-catalog", 60_000, () => loadCatalog(supabase));
    const found = searchCatalog(catalog.entries, query);
    const shown = found.slice(0, 50);
    const described = catalog.entries.filter((e) => e.info).length;
    const label = [...query.forms, ...query.categories, ...query.keywords].slice(0, 3).join("·");
    return {
      result: {
        total_matching: found.length,
        shown: shown.length,
        products: shown.map((e) => {
          const low = lowestPrice(e);
          return {
            name: e.name,
            ingredient: e.info?.ingredient ?? "",
            category: e.info?.category ?? "",
            form: e.info?.form ?? "",
            ...(shown.length <= 30 ? { summary: e.info?.summary ?? "" } : {}),
            description_verified_by_staff: e.info ? e.info.status === "confirmed" : null,
            lowest_price_won: low?.won ?? null,
            lowest_price_vendor: low?.vendor ?? e.vendor ?? "",
            vendors_with_price: e.prices.length,
            in_price_compare_table: e.kind === "standard",
          };
        }),
        products_total: catalog.entries.length,
        products_with_description: described,
        note:
          (described === 0
            ? "품목 설명(성분·분류·제형)이 아직 하나도 채워지지 않았다. 지금은 품목 이름에 낱말이 들어 있는 것만 찾을 수 있고 forms·categories 조건은 아무것도 찾지 못한다. 이 사실을 답에 알릴 것. "
            : described < catalog.entries.length
              ? `품목 ${catalog.entries.length}개 중 ${catalog.entries.length - described}개는 아직 설명이 없어 이름으로만 찾아진다(빠진 품목이 있을 수 있다). `
              : "") +
          "마일리지·할인·배송비처럼 물건이 아닌 줄은 뺐다. " +
          "description_verified_by_staff 가 false 인 설명은 AI 가 쓴 것으로 사람이 아직 확인하지 않았다. 가격은 가격표의 지금 값(할인후)이고 null 이면 가격이 등록돼 있지 않다. in_price_compare_table 이 false 면 명세서로 새로 들어와 가격 비교표에 아직 연결하지 않은 품목이다." +
          (found.length > shown.length ? ` ${found.length}개 중 ${shown.length}개만 보여 준다. 조건을 좁히면 나머지를 볼 수 있다.` : ""),
      },
      source: { label: `약품 설명 · ${label}`, href: `/items/info?q=${encodeURIComponent(query.keywords[0] ?? query.forms[0] ?? query.categories[0] ?? "")}` },
    };
  }

  if (name === "price_changes") {
    if (![i.a_start, i.a_end, i.b_start, i.b_end].every(isDate)) return { result: { error: "네 날짜 모두 YYYY-MM-DD 여야 해요." } };
    const r = await fetchPriceAnalysis({ aStart: i.a_start as string, aEnd: i.a_end as string, bStart: i.b_start as string, bEnd: i.b_end as string, vendorId: null });
    const impact = (x: { deltaAbs: number; bQty: number }) => x.deltaAbs * x.bQty;
    const row = (x: (typeof r.rows)[number]) => ({
      item: x.name,
      a_won: x.aPrice,
      b_won: x.bPrice,
      change_pct: x.deltaPct == null ? null : Math.round(x.deltaPct * 10) / 10,
      extra_paid_in_b_won: impact(x),
    });
    const ok = r.rows.filter((x) => !x.suspect);
    return {
      result: {
        period: `A ${i.a_start}~${i.a_end} → B ${i.b_start}~${i.b_end}`,
        compared_items: r.comparedCount,
        weighted_inflation_pct: r.weightedInflationPct == null ? null : Math.round(r.weightedInflationPct * 10) / 10,
        risers: ok.filter((x) => x.deltaAbs > 0).sort((a, b) => impact(b) - impact(a)).slice(0, 10).map(row),
        fallers: ok.filter((x) => x.deltaAbs < 0).sort((a, b) => impact(a) - impact(b)).slice(0, 10).map(row),
        needs_review: r.rows.filter((x) => x.suspect).slice(0, 10).map(row),
        note: "두 기간 모두 명세서에 나온 품목만 비교한다. needs_review 는 단가가 2배 이상 달라져 입력 오류일 수 있는 품목으로, 인상률 계산에서 빠져 있다.",
      },
      source: { label: "단가 분석", href: "/price-analysis" },
    };
  }

  if (name === "delayed_orders") {
    const { data, error } = await supabase
      .from("orders")
      .select("id, item_name, quantity, unit, vendor_name, dispatched_at, created_at, requester:profiles!requester_id(full_name)")
      .eq("type", "order")
      .eq("status", "ordered")
      .limit(1000);
    if (error) return { result: { error: "주문을 읽지 못했어요." } };
    const now = new Date();
    const rows = ((data ?? []) as unknown as { item_name: string; quantity: number; unit: string | null; vendor_name: string | null; dispatched_at: string | null; created_at: string; requester: { full_name: string | null } | null }[])
      .map((o) => ({ item: o.item_name, qty: o.quantity, unit: o.unit ?? "", vendor: o.vendor_name ?? "", requester: o.requester?.full_name ?? "", days_waiting: daysWaiting(o, now) }))
      .filter((o) => o.days_waiting >= DELAY_FIRST_DAYS)
      .sort((a, b) => b.days_waiting - a.days_waiting);
    return {
      result: { waiting_for_arrival_total: (data ?? []).length, delayed_count: rows.length, delayed: rows.slice(0, 30) },
      source: { label: "검수 · 7일 넘게 입고 안 됨", href: "/inspection" },
    };
  }

  if (name === "search_orders") {
    const q = text(i.query);
    const vendor = text(i.vendor);
    const status = ["pending", "ordered", "inspecting", "out_of_stock"].includes(i.status as string) ? (i.status as string) : null;
    let query = supabase
      .from("orders")
      .select("item_name, quantity, unit, status, vendor_name, created_at, requester:profiles!requester_id(full_name)", { count: "exact" })
      .eq("type", "order");
    if (q) query = query.ilike("item_name", like(q));
    if (vendor) query = query.ilike("vendor_name", like(vendor));
    if (status) query = query.eq("status", status);
    if (isDate(i.since)) query = query.gte("created_at", `${i.since}T00:00:00+09:00`);
    const { data, count, error } = await query.order("created_at", { ascending: false }).limit(30);
    if (error) return { result: { error: "주문을 읽지 못했어요." } };
    const rows = (data ?? []) as unknown as { item_name: string; quantity: number; unit: string | null; status: string; vendor_name: string | null; created_at: string; requester: { full_name: string | null } | null }[];
    return {
      result: {
        total_matching: count ?? rows.length,
        shown: rows.length,
        orders: rows.map((o) => ({
          date: o.created_at.slice(0, 10),
          item: o.item_name,
          qty: o.quantity,
          unit: o.unit ?? "",
          status: ORDER_STATUS_LABEL[o.status as OrderStatus] ?? o.status,
          vendor: o.vendor_name ?? "",
          requester: o.requester?.full_name ?? "",
        })),
      },
      source: { label: q ? `조회 · ${q}` : "조회", href: q ? `/search?q=${encodeURIComponent(q)}` : "/search" },
    };
  }

  return { result: { error: `알 수 없는 도구: ${name}` } };
}

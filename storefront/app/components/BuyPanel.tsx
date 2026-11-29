import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { ApiError, api, call, errorText, type Product, type Variant } from "../api/client";
import { t } from "../i18n/ko";
import { won } from "../lib/format";
import { ErrorBanner, Stepper, Swatch } from "./ui";

/** Selected value per option; the variant is the one that has all of them. */
function findVariant(p: Product, sel: Record<string, string>): Variant | undefined {
  if (p.options.length === 0) return p.variants[0];
  return p.variants.find((v) => p.options.every((o) => sel[o.id] && v.option_value_ids.includes(sel[o.id])));
}

/** A value is available if some buyable variant has it and the other choices made so far. */
function available(p: Product, sel: Record<string, string>, optionId: string, valueId: string): boolean {
  return p.variants.some(
    (v) =>
      v.buyable &&
      v.option_value_ids.includes(valueId) &&
      p.options.every((o) => o.id === optionId || !sel[o.id] || v.option_value_ids.includes(sel[o.id])),
  );
}

function initialSelection(p: Product, variantId?: string): Record<string, string> {
  const sel: Record<string, string> = {};
  const v = variantId ? p.variants.find((x) => x.id === variantId) : undefined;
  for (const o of p.options) {
    const fromVariant = v && o.values.find((ov) => v.option_value_ids.includes(ov.id));
    if (fromVariant) sel[o.id] = fromVariant.id;
    else if (o.values.length === 1) sel[o.id] = o.values[0].id;
  }
  return sel;
}

/**
 * Options, quantity, units left and Buy now (boards C and D). Buy now holds the stock
 * for 10 minutes and opens checkout; signed-out visitors sign in first and
 * come back to this product with the same choice.
 */
export function BuyPanel({
  product: p,
  initialVariant,
  initialQty = 1,
}: {
  product: Product;
  initialVariant?: string;
  initialQty?: number;
}) {
  const navigate = useNavigate();
  const [sel, setSel] = useState(() => initialSelection(p, initialVariant));
  const [qty, setQty] = useState(initialQty);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const variant = useMemo(() => findVariant(p, sel), [p, sel]);
  const price = variant?.price_won ?? p.price_won;
  const missing = p.options.find((o) => !sel[o.id]);
  // Units left of the chosen variant (counted stock only).
  const left = variant?.buyable ? (variant.available_qty ?? null) : null;

  function choose(optionId: string, valueId: string) {
    setSel({ ...sel, [optionId]: valueId });
    setError(undefined);
  }

  async function buy() {
    if (!variant) {
      setError(missing ? t.product.chooseOption(missing.name) : t.product.unavailable);
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const co = await call(api.POST("/api/checkout", { body: { lines: [{ variant_id: variant.id, qty }] } }));
      navigate(`/checkout/${co.id}`);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        const back = `/products/${p.id}?buy=${variant.id}&qty=${qty}`;
        navigate(`/signup?next=${encodeURIComponent(back)}&product=${encodeURIComponent(p.title)}`);
        return;
      }
      setError(errorText(e));
      setBusy(false);
    }
  }

  return (
    <div className="buy">
      {p.options.map((o) => {
        const chosen = o.values.find((v) => v.id === sel[o.id]);
        const colors = o.values.some((v) => v.hex1);
        return (
          <div className="opt" key={o.id} role="radiogroup" aria-label={o.name}>
            <div className="ol">
              {o.name} {chosen && <b>{chosen.label}</b>}
            </div>
            <div className={colors ? "swrow" : "chips"}>
              {o.values.map((v) => {
                const ok = available(p, sel, o.id, v.id);
                const on = sel[o.id] === v.id;
                return colors ? (
                  <button
                    key={v.id}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    aria-label={v.label + (ok ? "" : ` · ${t.product.soldOut}`)}
                    title={v.label}
                    className={"swbtn" + (on ? " on" : "") + (ok ? "" : " dis")}
                    disabled={!ok}
                    onClick={() => choose(o.id, v.id)}
                  >
                    <Swatch hex1={v.hex1 ?? "#ddd"} hex2={v.hex2} size={32} />
                  </button>
                ) : (
                  <button
                    key={v.id}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    className={"chip" + (on ? " on" : "") + (ok ? "" : " dis")}
                    disabled={!ok}
                    onClick={() => choose(o.id, v.id)}
                  >
                    {v.label}
                    {ok ? "" : ` · ${t.product.soldOut}`}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
      <div className="opt row">
        <div className="ol">{t.product.qty}</div>
        <Stepper label={t.product.qty} value={qty} min={1} max={Math.max(1, Math.min(99, (variant ? variant.available_qty : null) ?? 99))} onChange={setQty} />
      </div>
      {p.buyable && <p className="stocknote">{left != null ? t.product.left(left, p.options.length > 0 ? variant?.label : undefined) : t.product.holdNote}</p>}
      <ErrorBanner text={error} />
      {/* On phones this bar is fixed to the bottom of the screen (board D). */}
      <div className="buybar">
        <button type="button" className="btn btn-pri full" disabled={busy || !p.buyable} onClick={() => void buy()}>
          {busy ? t.product.buying : p.buyable ? `${t.product.buyNow} · ${won(price * qty)}` : t.product.soldOut}
        </button>
      </div>
    </div>
  );
}

import { Link } from "react-router";
import type { Product } from "../api/client";
import { t } from "../i18n/ko";
import { won } from "../lib/format";
import { badgeOf } from "../lib/product";
import { Badge, Photo, Swatch } from "./ui";

/** Color swatches of a product's first option that has colors. */
export function ProductSwatches({ product, size = 12 }: { product: Product; size?: number }) {
  const opt = product.options.find((o) => o.values.some((v) => v.hex1));
  if (!opt) return null;
  return (
    <span className="sws">
      {opt.values.slice(0, 4).map((v) => (
        <Swatch key={v.id} hex1={v.hex1} hex2={v.hex2} size={size} />
      ))}
    </span>
  );
}

const badgeText = { sold: t.product.soldOut, low: t.product.lowStock, new: t.product.newBadge };

/**
 * A product card (components board): photo with a badge, name, price,
 * swatches and the shipping line. `number` is the item's No. in the stream.
 * `now` comes from the loader, so the server and the browser agree on 신상.
 */
export function ProductCard({ product, number, now }: { product: Product; number?: number; now: number }) {
  const badge = badgeOf(product, now);
  return (
    <Link className={"card" + (product.sold_out ? " sold" : "")} to={`/products/${product.id}`} data-testid="product-card">
      <span className="card-img">
        <Photo src={product.photos[0]} size="100%" radius={12} alt={product.title} />
        <span className="card-badges">
          {number != null && <Badge kind="number">{t.product.number(number)}</Badge>}
          {badge && <Badge kind={badge}>{badgeText[badge]}</Badge>}
        </span>
      </span>
      <span className="card-info">
        <span className="cname">{product.title}</span>
        <span className="crow">
          <span className="price">{won(product.price_won)}</span>
          <ProductSwatches product={product} />
        </span>
        <span className="cmeta">{t.product.meta}</span>
      </span>
    </Link>
  );
}

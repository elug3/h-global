import { Link } from "react-router";
import type { Product } from "../api/client";
import { t } from "../i18n/ko";
import { won } from "../lib/format";
import { Photo, Swatch } from "./ui";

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

/** A product card for the home list. */
export function ProductCard({ product }: { product: Product }) {
  return (
    <Link className={"card" + (product.sold_out ? " sold" : "")} to={`/products/${product.id}`}>
      <span className="card-img">
        <Photo src={product.photos[0]} size="100%" radius={12} alt={product.title} />
        {product.sold_out && (
          <span className="soldov">
            <span>{t.product.soldOut}</span>
          </span>
        )}
      </span>
      <span className="cname">{product.title}</span>
      <span className="crow">
        <span className="price">{won(product.price_won)}</span>
        <ProductSwatches product={product} />
      </span>
    </Link>
  );
}

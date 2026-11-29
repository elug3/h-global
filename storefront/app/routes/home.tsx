import { useLoaderData } from "react-router";
import { serverApi } from "../api/client";
import { ProductCard } from "../components/ItemCard";
import { t } from "../i18n/ko";
import type { Route } from "./+types/home";

export async function loader({ request }: Route.LoaderArgs) {
  const products = await serverApi(request)
    .GET("/api/products", { params: { query: { limit: 60 } } })
    .then((r) => r.data?.items ?? []);
  return { products };
}

/** Home: the products on sale. The storefront shows products only, no broadcasts. */
export default function Home() {
  const { products } = useLoaderData<typeof loader>();
  return (
    <main className="page">
      <section>
        <div className="sech">
          <h2>{t.home.onSale}</h2>
        </div>
        {products.length === 0 ? (
          <p className="muted empty">{t.home.empty}</p>
        ) : (
          <div className="grid2" data-testid="products">
            {products.map((p) => (
              <ProductCard key={p.id} product={p} />
            ))}
          </div>
        )}
      </section>
    </main>
  );
}

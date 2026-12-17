import type { Bindings } from "../../bindings";
import { sanitizeError } from "./logger/sanitize";
import type { Cart, Product, ProductOption } from "./types";
export function commerce(env: Bindings) {
  const FOURTHWALL_API_URL = env.FW_API_URL || "https://storefront-api.fourthwall.com/v1";
  const STOREFRONT_TOKEN = env.FW_STOREFRONT_TOKEN;
  const MAX_PRODUCT_LIMIT = 100;
  const DEFAULT_PRODUCT_LIMIT = 100;

  if (!STOREFRONT_TOKEN) {
    console.warn(
      { operation: "fourthwall_config" },
      "FW_STOREFRONT_TOKEN is not set. Fourthwall API calls will fail.",
    );
  }

  interface FourthwallProduct {
    id: string;
    name: string;
    slug: string;
    description: string;
    images: {
      url: string;
      transformedUrl: string;
      width: number;
      height: number;
    }[];
    variants: {
      id: string;
      name: string;
      sku: string;
      unitPrice: { value: number; currency: string };
      compareAtPrice?: { value: number; currency: string };
      attributes: {
        description: string;
        color?: { name: string; swatch: string };
        size?: { name: string };
      };
      stock: { type: "LIMITED" | "UNLIMITED"; inStock?: number };
      images: { url: string; transformedUrl: string }[];
    }[];
  }

  interface FourthwallCart {
    id: string;
    items: {
      variant: {
        id: string;
        name: string;
        sku: string;
        unitPrice: { value: number; currency: string };
        attributes: {
          description: string;
          color?: { name: string; swatch: string };
          size?: { name: string };
        };
        images: { url: string; transformedUrl: string }[];
        product: {
          id: string;
          name: string;
          slug: string;
        };
      };
      quantity: number;
    }[];
  }

  async function fourthwallFetch<T>({
    path,
    cache,
  }: {
    path: string;
    cache?: "no-store" | "no-cache";
  }): Promise<T> {
    try {
      // Ensure clean URL construction
      const baseUrl = FOURTHWALL_API_URL.endsWith("/")
        ? FOURTHWALL_API_URL
        : `${FOURTHWALL_API_URL}/`;
      const cleanPath = path.startsWith("/") ? path.slice(1) : path;
      const url = `${baseUrl}${cleanPath}`;

      const result = await fetch(url, {
        cache,
        headers: {
          "Content-Type": "application/json",
        },
        method: "GET",
      });

      if (!result.ok) {
        const errorText = await result.text();
        console.error(
          { operation: "fourthwall_fetch", status: result.status },
          "Fourthwall API error",
        );
        throw new Error(`HTTP ${result.status}: ${errorText}`);
      }

      const body = (await result.json()) as T;
      return body;
    } catch (error) {
      console.error(
        { error: sanitizeError(error), operation: "fourthwall_fetch" },
        "Fourthwall fetch error",
      );
      throw error;
    }
  }

  async function fourthwallMutate<T>({
    path,
    body,
    method = "POST",
  }: {
    path: string;
    body?: unknown;
    method?: "POST" | "PUT" | "DELETE";
  }): Promise<T> {
    try {
      const baseUrl = FOURTHWALL_API_URL.endsWith("/")
        ? FOURTHWALL_API_URL
        : `${FOURTHWALL_API_URL}/`;
      const cleanPath = path.startsWith("/") ? path.slice(1) : path;
      const url = `${baseUrl}${cleanPath}`;

      console.debug(
        { method, operation: "fourthwall_mutate", path: cleanPath.split("?")[0] },
        "Mutating Fourthwall",
      );

      const result = await fetch(url, {
        body: body ? JSON.stringify(body) : undefined,
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
        },
        method,
      });

      const responseBody = (await result.json()) as { message?: string };

      if (!result.ok) {
        throw new Error(responseBody.message || "Fourthwall API error");
      }

      return responseBody as T;
    } catch (error) {
      throw new Error(`Fourthwall API error: ${error}`, { cause: error });
    }
  }

  function transformProduct(fwProduct: FourthwallProduct): Product {
    // Add debug logging to verify stock data
    console.debug(
      {
        operation: "transform_product",
        product_id: fwProduct.id,
        variants: fwProduct.variants.map((v) => ({
          available: v.stock.type === "UNLIMITED" || (v.stock.inStock || 0) > 0,
          id: v.id,
          in_stock: v.stock.inStock,
          stock_type: v.stock.type,
        })),
      },
      "Transforming product with stock data",
    );

    const prices = fwProduct.variants.map((v) => Number.parseFloat(v.unitPrice.value.toString()));
    const minPrice = Math.min(...prices);
    const maxPrice = Math.max(...prices);
    const currency = fwProduct.variants[0]?.unitPrice.currency || "USD";

    // Extract unique options from variants
    const optionsMap = new Map<string, Set<string>>();
    fwProduct.variants.forEach((variant) => {
      if (variant.attributes.color) {
        if (!optionsMap.has("Color")) {
          optionsMap.set("Color", new Set());
        }
        optionsMap.get("Color")?.add(variant.attributes.color.name);
      }
      if (variant.attributes.size) {
        if (!optionsMap.has("Size")) {
          optionsMap.set("Size", new Set());
        }
        optionsMap.get("Size")?.add(variant.attributes.size.name);
      }
    });

    const options: ProductOption[] = [...optionsMap.entries()].map(([name, values]) => ({
      id: name.toLowerCase(),
      name,
      values: [...values],
    }));

    return {
      availableForSale: fwProduct.variants.some(
        (v) => v.stock.type === "UNLIMITED" || (v.stock.inStock || 0) > 0,
      ),
      description: fwProduct.description,
      descriptionHtml: fwProduct.description,
      featuredImage: {
        altText: fwProduct.name,
        height: fwProduct.images[0]?.height || 800,
        url: fwProduct.images[0]?.transformedUrl || fwProduct.images[0]?.url || "",
        width: fwProduct.images[0]?.width || 800,
      },
      handle: fwProduct.slug,
      id: fwProduct.id,
      images: fwProduct.images.map((img) => ({
        altText: fwProduct.name,
        height: img.height,
        url: img.transformedUrl || img.url,
        width: img.width,
      })),
      options,
      priceRange: {
        maxVariantPrice: {
          amount: maxPrice.toString(),
          currencyCode: currency,
        },
        minVariantPrice: {
          amount: minPrice.toString(),
          currencyCode: currency,
        },
      },
      tags: [],
      title: fwProduct.name,
      variants: fwProduct.variants.map((v) => {
        // Determine availability: UNLIMITED stock is always available
        // LIMITED stock is available if inStock > 0
        const availableForSale = v.stock.type === "UNLIMITED" || (v.stock.inStock || 0) > 0;

        const selectedOptions = [
          {
            name: "Size",
            value: v.attributes.size?.name,
          },
          {
            name: "Color",
            value: v.attributes.color?.name,
          },
        ]
          .filter((opt): opt is { name: string; value: string } => Boolean(opt.value))
          .map((opt) => ({ name: opt.name, value: opt.value }));

        return {
          availableForSale,
          id: v.id,
          images: v.images.map((img) => ({
            altText: fwProduct.name,
            height: 800,
            url: img.transformedUrl || img.url,
            width: 800,
          })),
          price: {
            amount: v.unitPrice.value.toString(),
            currencyCode: v.unitPrice.currency,
          },
          selectedOptions,
          title: v.name,
        };
      }),
    };
  }

  function transformCart(fwCart: FourthwallCart, currency: string): Cart {
    const lines = fwCart.items.map((item) => {
      const totalAmount = item.variant.unitPrice.value * item.quantity;
      return {
        cost: {
          totalAmount: {
            amount: totalAmount.toString(),
            currencyCode: currency,
          },
        },
        id: `${item.variant.id}-${fwCart.id}`,
        merchandise: {
          id: item.variant.id,
          product: {
            featuredImage: {
              altText: item.variant.product.name,
              height: 800,
              url: item.variant.images[0]?.transformedUrl || item.variant.images[0]?.url || "",
              width: 800,
            },
            handle: item.variant.product.slug,
            id: item.variant.product.id,
            title: item.variant.product.name,
          },
          selectedOptions: [
            ...(item.variant.attributes.color
              ? [{ name: "Color", value: item.variant.attributes.color.name }]
              : []),
            ...(item.variant.attributes.size
              ? [{ name: "Size", value: item.variant.attributes.size.name }]
              : []),
          ],
          title: item.variant.name,
        },
        quantity: item.quantity,
      };
    });

    const totalAmount = lines.reduce(
      (sum, line) => sum + Number.parseFloat(line.cost.totalAmount.amount),
      0,
    );
    const totalQuantity = lines.reduce((sum, line) => sum + line.quantity, 0);

    return {
      cost: {
        subtotalAmount: {
          amount: totalAmount.toString(),
          currencyCode: currency,
        },
        totalAmount: {
          amount: totalAmount.toString(),
          currencyCode: currency,
        },
      },
      currency,
      id: fwCart.id,
      lines,
      totalQuantity,
    };
  }

  function normalizeProductLimit(limit: number): number {
    if (!Number.isFinite(limit) || limit < 1) {
      return DEFAULT_PRODUCT_LIMIT;
    }

    return Math.min(Math.trunc(limit), MAX_PRODUCT_LIMIT);
  }

  async function fetchProductsFromSource(currency: string, limit: number): Promise<Product[]> {
    const data = await fourthwallFetch<{ results: FourthwallProduct[] }>({
      path: `collections/all/products?storefront_token=${STOREFRONT_TOKEN}&currency=${currency}&size=${limit}`,
    });

    console.info(
      { count: data.results.length, operation: "get_products", requested_limit: limit },
      "Found products",
    );

    return data.results.map(transformProduct);
  }

  async function fetchProductFromSource(slug: string, currency: string): Promise<Product> {
    const data = await fourthwallFetch<FourthwallProduct>({
      path: `products/${slug}?storefront_token=${STOREFRONT_TOKEN}&currency=${currency}`,
    });

    return transformProduct(data);
  }

  async function getProducts(currency = "USD", limit = DEFAULT_PRODUCT_LIMIT): Promise<Product[]> {
    const normalizedLimit = normalizeProductLimit(limit);

    try {
      return await fetchProductsFromSource(currency, normalizedLimit);
    } catch (error) {
      console.error(
        {
          currency,
          error: sanitizeError(error),
          limit: normalizedLimit,
          operation: "get_products",
        },
        "Error fetching products",
      );
      return [];
    }
  }

  async function getProduct(slug: string, currency = "USD"): Promise<Product | undefined> {
    if (!slug || slug === "undefined") {
      console.warn({ operation: "get_product", slug }, "getProduct called with invalid slug");
      return undefined;
    }

    try {
      return await fetchProductFromSource(slug, currency);
    } catch (error) {
      console.error(
        { error: sanitizeError(error), operation: "get_product", slug },
        "Error fetching product",
      );
      return undefined;
    }
  }

  async function createCart(): Promise<Cart> {
    const data = await fourthwallMutate<FourthwallCart>({
      body: { items: [] },
      path: `carts?storefront_token=${STOREFRONT_TOKEN}&currency=USD`,
    });

    return transformCart(data, "USD");
  }

  async function getCart(cartId: string | undefined, currency = "USD"): Promise<Cart | undefined> {
    if (!cartId) {
      return undefined;
    }

    try {
      const data = await fourthwallFetch<FourthwallCart>({
        cache: "no-store",
        path: `carts/${cartId}?storefront_token=${STOREFRONT_TOKEN}&currency=${currency}`,
      });

      return transformCart(data, currency);
    } catch (error) {
      console.error(
        { cartId, error: sanitizeError(error), operation: "get_cart" },
        "Failed to fetch cart",
      );
      return undefined;
    }
  }

  async function addToCart(
    cartId: string,
    lines: { merchandiseId: string; quantity: number }[],
  ): Promise<Cart> {
    const data = await fourthwallMutate<FourthwallCart>({
      body: {
        items: lines.map((line) => ({
          quantity: line.quantity,
          variantId: line.merchandiseId,
        })),
      },
      path: `carts/${cartId}/add?storefront_token=${STOREFRONT_TOKEN}&currency=USD`,
    });

    return transformCart(data, "USD");
  }

  async function updateCart(
    cartId: string,
    lines: { id: string; merchandiseId: string; quantity: number }[],
  ): Promise<Cart> {
    const data = await fourthwallMutate<FourthwallCart>({
      body: {
        items: lines.map((line) => ({
          quantity: line.quantity,
          variantId: line.merchandiseId,
        })),
      },
      path: `carts/${cartId}/change?storefront_token=${STOREFRONT_TOKEN}&currency=USD`,
    });

    return transformCart(data, "USD");
  }

  async function removeFromCart(cartId: string, variantIds: string[]): Promise<Cart> {
    // Provider IDs can contain hyphens; never derive them from presentation IDs.
    const items = variantIds.map((variantId) => ({ variantId }));

    try {
      const data = await fourthwallMutate<FourthwallCart>({
        body: { items },
        path: `carts/${cartId}/remove?storefront_token=${STOREFRONT_TOKEN}&currency=USD`,
      });

      return transformCart(data, "USD");
    } catch (error) {
      // Fourthwall can apply a remove before returning an error. Reconcile once
      // so the API reports success when the requested lines are already gone.
      const currentCart = await getCart(cartId, "USD");
      if (
        currentCart &&
        variantIds.every(
          (variantId) => !currentCart.lines.some((line) => line.merchandise.id === variantId),
        )
      ) {
        return currentCart;
      }

      throw error;
    }
  }

  return { getProducts, getProduct, createCart, getCart, addToCart, updateCart, removeFromCart };
}

import Page, { loadPage, loadPageMetadata } from "@/app/artists/[slug]/page";
import { pageHead } from "@/lib/page-head";
import { createFileRoute, notFound } from "@tanstack/react-router";
export const Route = createFileRoute("/artists/$slug")({
  validateSearch: (search: Record<string, unknown>): Record<string, string> =>
    Object.fromEntries(
      Object.entries(search)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => [k, String(v)]),
    ),
  loaderDeps: ({ search }) => ({ search }),
  loader: async ({ params, deps }) => {
    const metadata = await loadPageMetadata({ data: params });
    if (!metadata) {
      throw notFound();
    }
    return { data: await loadPage({ data: { params, search: deps.search } }), metadata };
  },
  head: ({ loaderData }) => pageHead(loaderData?.metadata),
  component: () => <Page data={Route.useLoaderData().data} />,
});

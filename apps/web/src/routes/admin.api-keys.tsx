import Page from "@/app/admin/api-keys/page";
import { createFileRoute, redirect } from "@tanstack/react-router";
export const Route = createFileRoute("/admin/api-keys")({
  // API keys are for super_admins only; writers never see this page.
  beforeLoad: ({ context }) => {
    if (!context.session?.roles.includes("super_admin")) throw redirect({ to: "/admin" });
  },
  component: Page,
});

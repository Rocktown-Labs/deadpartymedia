import Page from "@/app/admin/api-keys/page";
import { createFileRoute } from "@tanstack/react-router";
export const Route = createFileRoute("/admin/api-keys")({ component: Page });

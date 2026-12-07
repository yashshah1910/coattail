import type { Metadata } from "next";

import { CreateVaultForm } from "@/components/CreateVaultForm";

export const metadata: Metadata = { title: "Create a vault" };

export default function CreatePage() {
  return <CreateVaultForm />;
}

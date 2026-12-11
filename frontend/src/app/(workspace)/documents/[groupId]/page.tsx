"use client";

import { useParams } from "next/navigation";
import { DocumentDetail } from "@/components/documents/DocumentDetail";

export default function DocumentDetailPage() {
  const { groupId } = useParams<{ groupId: string }>();
  return <DocumentDetail groupId={groupId} />;
}

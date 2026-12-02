import { OfficialDefence } from "@/components/shared/official-defence";
import { PageHeader } from "@/components/shared/page-header";

export default function HodDefencePage() {
  return (
    <div>
      <PageHeader title="Defence" />
      <OfficialDefence canEdit />
    </div>
  );
}

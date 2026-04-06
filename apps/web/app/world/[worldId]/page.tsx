import { WorldStudio } from "../../../components/world-studio";

export default async function WorldPage({
  params,
}: {
  params: Promise<{ worldId: string }>;
}) {
  const { worldId } = await params;

  return <WorldStudio worldId={worldId} />;
}


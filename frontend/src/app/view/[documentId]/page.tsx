import { FileViewer } from "@/components/viewer/FileViewer";

/** Opens one stored document version in its own tab. `?page=` scrolls a PDF to the cited page. */
export default async function ViewPage({
  params,
  searchParams,
}: PageProps<"/view/[documentId]">) {
  const { documentId } = await params;
  const pageNumber = Number((await searchParams).page);
  return (
    <FileViewer
      documentId={documentId}
      citedPage={
        Number.isInteger(pageNumber) && pageNumber > 0 ? pageNumber : null
      }
    />
  );
}

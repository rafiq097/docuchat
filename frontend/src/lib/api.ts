export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const FALLBACK_MESSAGE = "Something went wrong. Please try again.";

/** Calls the backend through the /api proxy and turns its { error } body into an ApiError. */
export async function request<T = void>(method: string, path: string, body?: object): Promise<T> {
  const isForm = body instanceof FormData;
  const response = await fetch(`/api${path}`, {
    method,
    credentials: "include",
    headers: body && !isForm ? { "Content-Type": "application/json" } : undefined,
    body: isForm ? body : body && JSON.stringify(body),
  });

  if (response.status === 204)
    return undefined as T;

  const data = await response.json().catch(() => null);
  if (!response.ok)
    throw new ApiError(response.status, data?.error?.code ?? "UNKNOWN", data?.error?.message ?? FALLBACK_MESSAGE);
  return data as T;
}

/** In-app viewer for one stored document version. PDFs scroll to the given page. */
export const documentViewUrl = (documentId: string, pageNumber?: number) =>
  `/view/${documentId}${pageNumber ? `?page=${pageNumber}` : ""}`;

export const errorMessage = (error: unknown) => (error instanceof Error ? error.message : FALLBACK_MESSAGE);

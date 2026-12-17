import { HttpError } from "@/server/auth";
import { route } from "@/server/api/handler";
import { listDocuments, UPLOAD_TYPES, uploadDocument } from "@/server/services/agents";

export const dynamic = "force-dynamic";

/** Vercel caps a function request body at about 4.5 MB; larger scans go through the worker's folder source. */
const MAX_BYTES = 4_400_000;

export const GET = route({ role: "analyst" }, async () => listDocuments());

export const POST = route({ role: "analyst" }, async ({ request }) => {
  const form = await request.formData();
  const files = form.getAll("file").filter((value): value is File => value instanceof File);
  if (files.length === 0) throw new HttpError(400, "Attach at least one file.");
  const results = [];
  for (const file of files) {
    if (!UPLOAD_TYPES.includes(file.type)) throw new HttpError(415, `${file.name}: only PDF, PNG, JPEG and TIFF are accepted.`);
    if (file.size > MAX_BYTES) throw new HttpError(413, `${file.name} is over 4.4 MB. Split it or drop it in the worker inbox.`);
    results.push({ name: file.name, ...(await uploadDocument(file.name, file.type, Buffer.from(await file.arrayBuffer()))) });
  }
  return { results };
});

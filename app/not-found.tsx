import Link from "next/link";

export default function NotFound() {
  return (
    <div className="p-10">
      <h1 className="text-2xl font-semibold">That record is not in the book</h1>
      <p className="mt-2 text-sm text-muted-foreground">The asset, owner, or page you asked for is not in this preview.</p>
      <Link href="/" className="mt-4 inline-flex text-sm font-medium text-primary">Back to Command Center</Link>
    </div>
  );
}

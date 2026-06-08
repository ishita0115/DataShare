export async function fetchCode(): Promise<string> {
  const res = await fetch("/api/code");
  if (!res.ok) throw new Error("Server error");
  return (await res.json()).code as string;
}

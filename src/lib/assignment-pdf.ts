export function assignmentTitle(name: string, fallback: string) {
  const title = name.normalize("NFKC").replace(/\.pdf$/i, "").replace(/[^\p{L}\p{M}\p{N}+#()]+/gu, " ").trim().slice(0, 140);
  return title.length >= 5 ? title : [fallback, title].filter(Boolean).join(" ");
}

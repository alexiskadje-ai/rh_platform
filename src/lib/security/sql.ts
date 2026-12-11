const VECTOR_LITERAL = /^\[[0-9eE+.,\-]+\]$/;

export function isVectorLiteral(value: string) {
  return VECTOR_LITERAL.test(value);
}

export function vectorLiteral(values: number[]) {
  if (!values.length || values.some((value) => !Number.isFinite(value))) {
    throw new Error("Vecteur invalide.");
  }
  const literal = `[${values.join(",")}]`;
  if (!isVectorLiteral(literal)) {
    throw new Error("Vecteur invalide.");
  }
  return literal;
}

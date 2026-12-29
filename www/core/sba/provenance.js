export function originalKnecSnapshotOf(result) {
  if (!result) return null;
  return {
    state: result.state ?? null,
    rawScore: result.rawScore ?? null,
    rawScoreText: result.rawScoreText ?? '',
    rawStatusText: result.rawStatusText ?? '',
    maxScore: result.maxScore ?? null,
    percentage: result.percentage ?? null,
    percentageReason: result.percentageReason ?? null,
    levelCode: result.levelCode ?? null,
    levelLabel: result.levelLabel ?? null,
    levelProvenance: result.levelProvenance ?? null,
    rawLevelText: result.rawLevelText ?? '',
    sourceRow: result.sourceRow ?? null,
    batchId: result.batchId ?? null,
    importedAt: result.importedAt || result.updatedAt || null
  };
}

export function originalKnecForResult(result, sourceKind = result?.sourceKind) {
  if (sourceKind !== 'knec_import') return null;
  return result?.originalKnec || originalKnecSnapshotOf(result);
}

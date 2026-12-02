/**
 * Extracts dynamic part, operation, process number, and machine metadata
 * from an inspection session/document payload.
 */
export function getInspectionMeta(session) {
  const partNumber = session?.part_number || '-';
  const partName = (session?.part_name || '').trim();
  const partDisplay = partName ? `${partNumber} (${partName})` : partNumber;
  const opName = (
    session?.template_name ||
    session?.operation_name ||
    session?.operation ||
    ''
  ).trim();
  const opMatch = opName.match(/(?:op|process(?:\s*no\.?)?)\s*#?\s*(\d+)/i);
  const processNo =
    session?.operation_number ||
    (opMatch ? opMatch[1] : null) ||
    (session?.template_version ? String(session.template_version) : null) ||
    '-';
  const machineCode = session?.machine_code || '-';
  return { partNumber, partName, partDisplay, opName, processNo, machineCode };
}

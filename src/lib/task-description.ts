const TECHNICAL_DETAILS_MARKER = "\nRouted department: ";

export type TaskTechnicalDetail = {
  label: string;
  value: string;
};

export type ParsedTaskDescription = {
  visibleText: string;
  technicalDetails: TaskTechnicalDetail[] | null;
};

export function parseTaskDescription(
  description: string | null,
): ParsedTaskDescription {
  if (!description) {
    return {
      visibleText: "ไม่มีรายละเอียดเพิ่มเติม",
      technicalDetails: null,
    };
  }

  const markerIndex = description.indexOf(
    TECHNICAL_DETAILS_MARKER,
  );

  if (markerIndex === -1) {
    return { visibleText: description, technicalDetails: null };
  }

  const visibleText = description
    .slice(0, markerIndex)
    .replace(/^Original Owner request:\n?/, "")
    .trim();

  const technicalDetails = description
    .slice(markerIndex + 1)
    .split("\n")
    .map((line) => {
      const separatorIndex = line.indexOf(": ");

      if (separatorIndex === -1) {
        return null;
      }

      return {
        label: line.slice(0, separatorIndex),
        value: line.slice(separatorIndex + 2),
      };
    })
    .filter(
      (detail): detail is TaskTechnicalDetail => detail !== null,
    );

  return {
    visibleText: visibleText || description,
    technicalDetails:
      technicalDetails.length > 0 ? technicalDetails : null,
  };
}

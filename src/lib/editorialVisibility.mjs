// Draft catalogs deliberately released on the test site still carry their
// calendar skeleton for future edits. Only material actually released gets a route.
export function hasDayReading(day) {
  return Boolean(day.contentMarkdown?.trim() || day.contentBlocks?.length);
}

export function readerQuarter(quarter, isPartial) {
  if (!isPartial) return quarter;
  return {
    ...quarter,
    lessons: quarter.lessons.map(lesson => ({
      ...lesson, days: lesson.days.filter(hasDayReading),
    })).filter(lesson => lesson.days.length),
  };
}

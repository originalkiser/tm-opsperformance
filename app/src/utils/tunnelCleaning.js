// Top to bottom in the six equal bands of the Arch-A-Day guide, page 3.
const sections = [
  ['Entry & loading', 'Entrance to A', 'Clean the entrance sign, door tracks, guide rails and correlator exterior. Check photo eyes and clear grit from the load area.'],
  ['Presoak & prep', 'A to B', 'Clean the entrance arch, presoak and bug prep manifolds, foamers and tire applicator frames. Remove splash residue and check for buildup or leaks.'],
  ['First wash group', 'B to C', 'Clean the first wraps, top brush supports, mitter frame and wheel blaster housings. Check for torn cloth, worn brushes and hydraulic leaks.'],
  ['Second wash group', 'C to D', 'Clean the remaining wraps, side washers, tire and poodle brush frames, second top brush supports, foam arches and blaster exteriors. Clear grit around the underbody grate.'],
  ['Finish & final rinse', 'D to E', 'Clean ceramic and wax arches, drying agent and spot-free rinse bars, signs and nozzle faces. Remove tire dressing from arms, bases, guards and the floor.'],
  ['Dryers & exit', 'E to exit', 'Wipe blower housings, beams, lights, signs and doors. Check mounts and clean the conveyor surround, trench lip and floor through the exit threshold.'],
]

export function tunnelCleaning(date) {
  // The date is already a site calendar day. Avoid converting it to the viewer’s timezone.
  const number = new Date(date + 'T00:00:00Z').getUTCDay()
  if (!number) return null
  const [title, bounds, task] = sections[number - 1]
  return { number, title, bounds, task }
}

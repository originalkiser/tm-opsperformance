import { decode } from 'fast-png'
import { sampleGrid as sample } from '../../supabase/functions/weather-history/grid.js'
export { gridUrl } from '../../supabase/functions/weather-history/grid.js'
export const sampleGrid = (bytes,start) => sample(bytes,start,decode)

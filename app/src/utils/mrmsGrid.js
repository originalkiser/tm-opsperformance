import { decode } from 'fast-png'
import { weatherCoordinates } from '../leadership/weatherCoordinates.js'

// NOAA CONUS MRMS MultiSensor_QPE_01H_Pass2. GRIB2 discipline 209,
// category 6, parameter 37. The product timestamp is the END of the hour.
export function gridUrl(start) {
  const end=new Date(start+3600000).toISOString().replace(/[-:]/g,'')
  const product='MultiSensor_QPE_01H_Pass2_00.00'
  return 'https://noaa-mrms-pds.s3.amazonaws.com/CONUS/'+product+'/'+end.slice(0,8)+
    '/MRMS_'+product+'_'+end.slice(0,8)+'-'+end.slice(9,15)+'.grib2.gz'
}

export function sampleGrid(bytes,start) {
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.length)
  const u32=i=>view.getUint32(i)
  const u16=i=>view.getUint16(i)
  // Fail closed on a changed grid, scan order, timestamp, bitmap or packing.
  if (u32(0)!==0x47524942 || bytes[6]!==209 || bytes[7]!==2 || u32(12)!==bytes.length ||
    u32(bytes.length-4)!==0x37373737 ||
    Date.UTC(u16(28),bytes[30]-1,bytes[31],bytes[32],bytes[33],bytes[34])!==start+3600000 ||
    u32(16)!==21 || u32(37)!==72 || u16(49)!==0 || u32(67)!==7000 || u32(71)!==3500 ||
    u32(75)!==1 || u32(79)!==1000000 || u32(83)!==54995000 || u32(87)!==230005000 ||
    u32(100)!==10000 || u32(104)!==10000 || bytes[108]!==0 ||
    u32(109)!==34 || bytes[118]!==6 || bytes[119]!==37 ||
    u32(143)!==21 || u16(152)!==41 || u16(158)!==0 || u16(160)!==1 ||
    u32(164)!==6 || bytes[169]!==255 || bytes[174]!==7 ||
    u32(191)!==7000 || u32(195)!==3500 || ![8,16].includes(bytes[162]) ||
    bytes[199]!==bytes[162] || bytes[200]!==0) throw Error('Unexpected NOAA grid')
  const {data}=decode(bytes.subarray(175,-4),{checkCrc:true})
  const readings={}
  for (const [code,[lat,lon]] of Object.entries(weatherCoordinates)) {
    const col=Math.floor((lon+130)*100), row=Math.floor((55-lat)*100)
    const mm=(data[row*7000+col]+view.getFloat32(154))/10
    if (Number.isFinite(mm) && mm>=0) readings[code]=mm
  }
  return readings
}

// Fake LibreHardwareMonitor server for demos/tests: node tests/fake-lhm.js
const LHM = { Text: 'Sensor', Children: [{ Text: 'DESKTOP', ImageURL: 'images_icon/computer.png', Children: [
  { Text: 'AMD Ryzen 7 7800X3D', ImageURL: 'images_icon/cpu.png', Children: [
    { Text: 'Temperatures', Children: [{ Text: 'Core (Tctl/Tdie)', Value: '58.5 °C', Children: [] }, { Text: 'CCD1 (Tdie)', Value: '52.0 °C', Children: [] }] },
    { Text: 'Powers', Children: [{ Text: 'Package', Value: '41.2 W', Children: [] }] },
    { Text: 'Clocks', Children: [{ Text: 'Core #1', Value: '4800 MHz', Children: [] }, { Text: 'Core #2', Value: '5000 MHz', Children: [] }] }] },
  { Text: 'AMD Radeon(TM) Graphics', ImageURL: 'images_icon/ati.png', Children: [{ Text: 'Temperatures', Children: [{ Text: 'GPU Core', Value: '40.0 °C', Children: [] }] }] },
  { Text: 'AMD Radeon RX 7800 XT', ImageURL: 'images_icon/ati.png', Children: [
    { Text: 'Temperatures', Children: [{ Text: 'GPU Core', Value: '61.0 °C', Children: [] }] },
    { Text: 'Load', Children: [{ Text: 'GPU Core', Value: '37.0 %', Children: [] }] },
    { Text: 'Data', Children: [{ Text: 'GPU Memory Used', Value: '4.5 GB', Children: [] }, { Text: 'GPU Memory Total', Value: '16.0 GB', Children: [] }] }] },
  { Text: 'Cooler Master AIO', ImageURL: 'images_icon/chip.png', Children: [{ Text: 'Fans', Children: [{ Text: 'Pump', Value: '2650 RPM', Children: [] }] }] },
  { Text: 'Samsung SSD', ImageURL: 'images_icon/hdd.png', Children: [{ Text: 'Throughput', Children: [{ Text: 'Read Rate', Value: '1.5 MB/s', Children: [] }, { Text: 'Write Rate', Value: '512 KB/s', Children: [] }] }] },
  { Text: 'Ethernet', ImageURL: 'images_icon/nic.png', Children: [{ Text: 'Throughput', Children: [{ Text: 'Upload Speed', Value: '100 KB/s', Children: [] }, { Text: 'Download Speed', Value: '2.0 MB/s', Children: [] }] }] },
]}] };
require('http').createServer((q,r)=>{r.setHeader('Content-Type','application/json');r.end(JSON.stringify(LHM));}).listen(8085,'127.0.0.1',()=>console.log('fake LHM on 8085'));

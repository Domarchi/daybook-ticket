"""Audits the screen the Android emulator is showing: every control a finger can tap must have a name a screen
reader can say and measure at least 48 dp on its shortest side.

    python3 scripts/auditar-accesibilidad.py "inicio del cliente"

It only reads the accessibility tree through adb (`uiautomator dump`); it changes nothing on the device.
"""
import re, subprocess, sys, xml.etree.ElementTree as ET
ADB = ['adb', '-s', 'emulator-5554']
name = sys.argv[1]
density = int(re.search(r'(\d+)', subprocess.check_output(ADB + ['shell', 'wm', 'density']).decode().split(':')[-1]).group(1))
px = density / 160
subprocess.check_output(ADB + ['shell', 'uiautomator', 'dump', '/sdcard/ui.xml'])
xml = subprocess.check_output(ADB + ['exec-out', 'cat', '/sdcard/ui.xml']).decode()
root = ET.fromstring(xml)
def label(node):
    own = (node.get('content-desc') or '').strip() or (node.get('text') or '').strip()
    if own: return own
    for child in node.iter():
        t = (child.get('content-desc') or '').strip() or (child.get('text') or '').strip()
        if t: return t
    return ''
issues, total = [], 0
for node in root.iter('node'):
    if node.get('package') != 'cl.daybook.ticket': continue
    if node.get('clickable') != 'true' and node.get('class') != 'android.widget.EditText': continue
    x1, y1, x2, y2 = map(int, re.findall(r'\d+', node.get('bounds')))
    w, h = (x2 - x1) / px, (y2 - y1) / px
    if w <= 0 or h <= 0: continue
    total += 1
    text = label(node)
    if not text: issues.append(f'sin nombre: {node.get("class")} {round(w)}x{round(h)}dp')
    elif min(w, h) < 47.5: issues.append(f'pequeño ({round(w)}x{round(h)}dp): {text[:50]}')
print(f'{name}: {total} controles, {len(issues)} observaciones')
for issue in issues: print('  -', issue)

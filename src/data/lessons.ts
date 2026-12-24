/** The Learn page: five tracks, each with one lesson on the page and more on the benches. */
export interface Lesson { id: string; title: string; text: string; href: string; bench: string }
export interface Track { id: string; title: string; intro: string; live: { id: string; title: string; goal: string }; lessons: Lesson[] }

export const TRACKS: Track[] = [
  {
    id: 'circuits', title: 'Circuits', intro: 'Voltage pushes, resistance holds back, and current is what gets through. Nearly everything else follows from that.',
    live: { id: 'live-led', title: 'Feed an LED the right current', goal: 'Run this LED from 5 V at 10 mA.' },
    lessons: [
      { id: 'divider', title: 'Split a voltage', text: 'Turn a potentiometer and pick any voltage between two others. Volume knobs and many sensors work this way.', href: '/circuits/#divider', bench: 'Circuit grid' },
      { id: 'rc', title: 'Fill and empty a capacitor', text: 'Flip the switch and time it. After R × C seconds, here 0.47, it has reached 63%.', href: '/circuits/#rc', bench: 'Circuit grid' },
      { id: 'lowpass', title: 'Keep the slow, lose the fast', text: 'One resistor and one capacitor. Raise the frequency past 1.6 kHz and the output shrinks and falls behind.', href: '/circuits/#lowpass', bench: 'Circuit grid' },
      { id: 'transistor', title: 'Let a small current steer a large one', text: 'Hold the button. A trickle into the transistor’s base turns on the whole lamp.', href: '/circuits/#transistor', bench: 'Circuit grid' },
      { id: 'bridge', title: 'Turn AC into DC', text: 'Four diodes and a capacitor. Shrink the capacitor and watch the ripple come back.', href: '/circuits/#bridge', bench: 'Circuit grid' },
      { id: 'timer', title: 'Blink without any code', text: 'A 555 chip fills and empties a capacitor forever. Turn R2 to set the pace.', href: '/circuits/#timer', bench: 'Circuit grid' },
    ],
  },
  {
    id: 'embedded', title: 'Boards and code', intro: 'A microcontroller is a chip whose pins do what your code says. Wire parts to those pins and the code has hands.',
    live: { id: 'live-blink', title: 'Change the code, change the light', goal: 'Make the light on pin 13 flash twice every second.' },
    lessons: [
      { id: 'pwm-fade', title: 'Fade a light', text: 'The pin is only ever fully on or fully off. Switch it fast enough and the average is what you see.', href: '/maker/#example=pwm-fade', bench: 'Breadboard' },
      { id: 'divider-adc', title: 'Read a knob', text: 'Turn the potentiometer and the sketch prints its position as a number from 0 to 1023.', href: '/maker/#example=divider-adc', bench: 'Breadboard' },
      { id: 'button-debounce', title: 'Count button presses', text: 'Metal contacts bounce. Take out the capacitor, press a few times, and check the count.', href: '/maker/#example=button-debounce', bench: 'Breadboard' },
      { id: 'transistor-switch', title: 'Run a motor', text: 'A motor wants more than a pin can give, so the pin drives a transistor and the transistor drives the motor.', href: '/maker/#example=transistor-switch', bench: 'Breadboard' },
      { id: 'burn-demo', title: 'Burn a few parts', text: 'An LED with no resistor, a capacitor in backwards, a short circuit. Cheaper to do here.', href: '/maker/#example=burn-demo', bench: 'Breadboard' },
      { id: 'wifi-web-led', title: 'Join a Wi-Fi network', text: 'An ESP32 joins a simulated access point and reports the signal strength. Move the router away and read it again.', href: '/maker/#example=wifi-web-led', bench: 'Breadboard' },
      { id: 'robot-line', title: 'Teach a robot to follow a line', text: 'Two sensors, two motors, twenty lines of code. Raise the speeds until it falls off.', href: '/maker/#example=robot-line', bench: 'Breadboard' },
    ],
  },
  {
    id: 'pcb', title: 'Circuit boards', intro: 'On a board the wires are flat copper, and their shape matters. Too thin and they heat up. Too close and they touch.',
    live: { id: 'live-track', title: 'How wide should a track be?', goal: 'Carry 3 A with less than 10 °C of warming, using the thinnest track you can.' },
    lessons: [
      { id: 'pcb-route', title: 'Lay out a blinking LED', text: 'Five parts, a few dashed lines. Replace every dashed line with copper and the light comes on.', href: '/pcb/#board', bench: 'PCB' },
      { id: 'pcb-rules', title: 'Know why the rules exist', text: 'Clearance, ground, bends and vias, each explained by the board that failed without it.', href: '/pcb/#rules', bench: 'PCB' },
      { id: 'pcb-impedance', title: 'Hit 50 ohms', text: 'For a fast signal the track’s width and its height above ground set an impedance. Find the width that gives 50 Ω.', href: '/pcb/#impedance', bench: 'PCB' },
    ],
  },
  {
    id: 'wireless', title: 'Radio', intro: 'A radio sends a pattern through the air and hopes enough of it arrives. Distance and noise decide whether it does.',
    live: { id: 'live-qam', title: 'Why Wi-Fi slows down as you walk away', goal: 'Use 64 points, stand as far away as you can, and keep the errors under 1 in 100.' },
    lessons: [
      { id: 'antenna', title: 'Tune an antenna', text: 'Pull it longer and shorter. At one length almost all the power leaves as radio waves.', href: '/wireless/#antenna', bench: 'Wireless' },
      { id: 'link', title: 'Send your own message', text: 'Type a sentence, move the receiver away, and watch which letters break first.', href: '/wireless/#link', bench: 'Wireless' },
      { id: 'channels', title: 'Share the air', text: 'Three transmitters talk at once. Slide them together until the receiver cannot tell them apart.', href: '/wireless/#channels', bench: 'Wireless' },
      { id: 'noise', title: 'Quiet a noisy neighbour', text: 'Filter, shield, twist and ground. See how many decibels each one buys.', href: '/wireless/#noise', bench: 'Wireless' },
      { id: 'beam', title: 'Aim without moving', text: 'Feed a row of antennas slightly out of step and the beam swings to one side.', href: '/wireless/#beam', bench: 'Wireless' },
      { id: 'fm-radio', title: 'Build an FM radio', text: 'Antenna, coil, capacitor, receiver and speaker, all on the breadboard.', href: '/maker/#example=fm-radio-breadboard', bench: 'Breadboard' },
    ],
  },
  {
    id: 'hdl', title: 'Chips', intro: 'In VHDL and Verilog you do not write steps. You describe hardware, and all of it runs at once, on every tick of a clock.',
    live: { id: 'live-divider', title: 'Slow a clock down', goal: 'Make the last light blink exactly once a second.' },
    lessons: [
      { id: 'led-counter', title: 'Write the same thing in Verilog', text: 'A counter on four LEDs. Change which bits you show and the pace changes with them.', href: '/lab/?example=led-counter', bench: 'HDL lab' },
      { id: 'clockdivider', title: 'Divide a clock in VHDL', text: 'The tutorial this site began with in 2016: how to turn 24 MHz into one blink a second.', href: '/post/clockdivider/', bench: 'Tutorial' },
      { id: 'seg7', title: 'Draw digits with seven lines', text: 'Four wires in, seven out, no clock at all. A decoder is a table made of logic.', href: '/post/decoder_7_seg_vhdl/', bench: 'Tutorial' },
      { id: 'uart-echo', title: 'Talk to your design', text: 'Type a letter. The design receives it one bit at a time and sends it back.', href: '/lab/?example=uart-echo', bench: 'HDL lab' },
      { id: 'pong', title: 'Make a video game from logic', text: 'Pong with no processor. Every pixel is worked out in the clock cycle it is drawn.', href: '/lab/?example=pong', bench: 'HDL lab' },
      { id: 'fpga-counter', title: 'See where your logic goes', text: 'Watch a counter being placed into the cells of an FPGA and wired up.', href: '/fpga/?example=fpga-counter', bench: 'FPGA' },
      { id: 'riscv', title: 'Step through a processor', text: 'Run a RISC-V program one instruction at a time and watch the registers change.', href: '/processors/?example=riscv-fibonacci#execution', bench: 'Processors' },
    ],
  },
];
export const LESSON_COUNT = TRACKS.reduce((n, t) => n + 1 + t.lessons.length, 0);

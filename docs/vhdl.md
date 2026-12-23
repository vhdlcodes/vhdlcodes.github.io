# VHDL in the Lab

`src/lab/vhdl/parse.ts` reads VHDL; `translate.ts` checks types, elaborates
the design with its generics and writes Verilog for the simulation engine.
`src/lab/project.ts` puts that together with the other files in the editor.

## Supported

- Entities, architectures, generics, ports `in`, `out`, `buffer`; packages
  in the same project; component and direct entity instances.
- `std_logic`, vectors, `unsigned`, `signed`, `integer` with ranges,
  `boolean`, enumerations, records, arrays (up to 64 Kbit per signal).
- Processes with sensitivity lists, `process (all)`, or `wait`; variables,
  `if`, `case`, `for`, `while`, `exit`, `next`; functions; aliases.
- `when/else`, `with/select`, `for generate`, `if generate`.
- `numeric_std`, `std_logic_unsigned`, and `math_real` for constants.
- Testbenches: `wait for`, `wait until`, `after` (inertial), `assert`,
  `report`, `to_string`, `'image`.

## Refused, with the line number

Procedures, `inout` ports, files, blocks, configurations, `case?`, several
values in one waveform, times finer than 10 ps, extended identifiers.

## Differences from a full simulator

- Values are 0, 1, X and Z. U, W and - are shown as X.
- A value outside an integer range is reported once and the run goes on;
  real VHDL stops.
- Within one delta cycle, the order in which processes print is not fixed
  by VHDL, so messages may come in another order than elsewhere.

## Timing

Each process becomes "run, then wait for the sensitivity list" and each
signal assignment is non-blocking, so updates arrive one delta cycle later,
as in VHDL. `wait for` resumes together with the signal updates of that
moment, not before them.

## Tests

`npm run test:vhdl` runs the designs in `tests/vhdl` through the site's own
engine and compares every printed line with what GHDL 6.1.0 printed.
`GHDL=/path/to/ghdl npm run test:vhdl` records the reference again.
`npm run build && npm run test:lab-vhdl` drives the Lab page.

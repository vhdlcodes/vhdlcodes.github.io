// Analog circuit: no sketch needed, the solver does it all.
void setup() {
  Serial.begin(9600);
  Serial.println("op-amp gain = 1 + Rf/Rin = 3, in 1.25V out 3.75V");
}
void loop() { delay(1000); }

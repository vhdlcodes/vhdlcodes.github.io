// Read the potentiometer on A0
void setup() { Serial.begin(9600); }
void loop() {
  int raw = analogRead(A0);
  float volts = raw * 5.0 / 1023.0;
  Serial.print("ADC ");
  Serial.print(raw);
  Serial.print("  ");
  Serial.print(volts);
  Serial.println(" V");
  delay(250);
}

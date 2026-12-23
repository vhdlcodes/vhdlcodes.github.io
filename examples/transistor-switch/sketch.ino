// Motor via NPN transistor on D9
void setup() { pinMode(9, OUTPUT); Serial.begin(9600); }
void loop() {
  Serial.println("motor ON");
  digitalWrite(9, HIGH);
  delay(1500);
  Serial.println("motor OFF (watch the flyback diode)");
  digitalWrite(9, LOW);
  delay(1500);
}

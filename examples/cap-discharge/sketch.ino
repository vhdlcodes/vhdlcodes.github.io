// Charge, then let the capacitor run the LED
void setup() {
  pinMode(8, OUTPUT);
  Serial.begin(9600);
}
void loop() {
  Serial.println("charging...");
  digitalWrite(8, HIGH);
  delay(3000);
  Serial.println("discharging through the LED");
  pinMode(8, INPUT);
  delay(4000);
  pinMode(8, OUTPUT);
}

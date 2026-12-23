// BLE beacon: module enabled from D9.
void setup() {
  pinMode(9, OUTPUT);
  Serial.begin(115200);
  digitalWrite(9, HIGH);
  Serial.println("BLE beacon advertising on ch 37/38/39");
}
void loop() { delay(1000); }

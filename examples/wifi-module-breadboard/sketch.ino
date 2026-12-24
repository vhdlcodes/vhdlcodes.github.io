// Wi-Fi module on the breadboard, enable on D8.
void setup() {
  pinMode(8, OUTPUT);
  pinMode(13, OUTPUT);
  Serial.begin(9600);
  digitalWrite(8, HIGH);
  Serial.println("wifi module enabled - scan in wireless panel");
  WiFi.begin("vhdlcodes-lab", "password");
  while (WiFi.status() != WL_CONNECTED) delay(100);
  Serial.print("IP: ");
  Serial.println(WiFi.localIP());
}
void loop() {
  digitalWrite(13, HIGH);
  delay(700);
  digitalWrite(13, LOW);
  delay(700);
}

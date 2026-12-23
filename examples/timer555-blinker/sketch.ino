// 555 astable: f = 1.44/((R1+2R2)C) = 4.8 Hz
void setup() {
  Serial.begin(9600);
  Serial.println("555 blinking at 4.8 Hz - dial R or C");
}
void loop() { delay(1000); }

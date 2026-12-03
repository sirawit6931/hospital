package main

import (
	"log"

	"github.com/joho/godotenv"

	"hospital-nav-backend/config"
	"hospital-nav-backend/keywords"
)

func main() {
	_ = godotenv.Load()
	if err := config.ConnectDatabase(); err != nil {
		log.Fatalf("Database connection error: %v", err)
	}
	if err := keywords.SyncAllKeywords(config.DB); err != nil {
		log.Fatalf("Auto-keywords sync failed: %v", err)
	}
}

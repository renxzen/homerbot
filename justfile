compose_file := "docker-compose.yml"
env_file := ".env"

# Build and start the container in the background
app-start:
	@docker compose \
		--file {{compose_file}} \
		--env-file {{env_file}} \
		up \
		--build \
		--force-recreate \
		--detach

# Stop and remove the container
app-stop:
	@docker compose \
		--file {{compose_file}} \
		--env-file {{env_file}} \
		down

# Stop the container and wipe volumes (resets SQLite DB and WhatsApp session)
app-clean:
	@docker compose \
		--file {{compose_file}} \
		--env-file {{env_file}} \
		down \
		--volumes \
		--remove-orphans

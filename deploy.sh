#! /usr/bin/env bash
# NOTE: always run locally, otherwise add a terraform backend

set -euo pipefail
trap "echo 'error: Script failed: see failed command'" ERR

command="${1:?please provide a command(provision/configure/restore/cleanup/smoke_test/stress_test/restore_test_setup)}"
shift

provision() {
  printf "\nCreating servers....\n"
  pushd terraform/
  terraform init
  terraform plan
  terraform apply
  popd

}

configure() {
  printf "\nConfiguring servers...\n"
  pushd ansible/
  ansible-galaxy install -r requirements.yml
  ansible-playbook site.yml
  popd
}

restore() {
  printf "\nRestoring servers...\n"
  pushd ansible/
  ansible-galaxy install -r requirements.yml
  ansible-playbook site.yml -e cli_enable_restore=true
  popd
}

smoke_test() {
  printf "\n Smoke testing... \n"
  k6 run -e ADMIN_USER="$1" -e ADMIN_PASSWORD="$2" tests/smoke-test.js
}

stress_test() {
  printf "\n Stress testing... \n"
  K6_WEB_DASHBOARD=true k6 run -e ADMIN_USER="$1" -e ADMIN_PASSWORD="$2" tests/stress-test.js
}

restore_test_setup() {
  printf "\n Setup restore test... \n"
  k6 run -e ADMIN_USER="$1" -e ADMIN_PASSWORD="$2" -e MODE="$3" tests/restore-test-setup.js
}

cleanup() {
  # FIX: make an ansible playbook which does this cleanup better.
  truncate -s 0 ~/.ssh/virtual_known_hosts
  pushd ansible/
  ansible-playbook cleanup.yml
  popd
  pushd terraform/
  terraform destroy
  popd
}

"$command" "$@"

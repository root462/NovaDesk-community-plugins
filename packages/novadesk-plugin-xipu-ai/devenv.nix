{ pkgs, ... }:
{
  packages = [ pkgs.go pkgs.nodejs ];
  env.GOTOOLCHAIN = "local";
}
